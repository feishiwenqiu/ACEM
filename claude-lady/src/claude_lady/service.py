"""Business logic behind the MCP tools. Pure Python and dependency-injected so it is testable without MCP/QQ."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from pathlib import Path
from typing import Callable

from . import errors
from .audio import router
from .config import Config
from .jobs import JobStore, SerialWorker
from .persona import Persona, load_persona, validate_spoken_text
from .qq.adapter import QQAdapter, make_adapter
from .tts import TTSEngine, make_engine

log = logging.getLogger(__name__)

OUTPUTS = {"speakers", "virtual_cable"}


class LadyService:
    def __init__(self, cfg: Config, engine: TTSEngine | None = None, adapter: QQAdapter | None = None,
                 player: router.Player | None = None, approve: Callable[[dict, float], str] | None = None,
                 persona: Persona | None = None):
        self.cfg = cfg
        self.persona = persona or load_persona(cfg.root)
        self.engine = engine or make_engine(cfg)
        self.adapter = adapter or make_adapter(cfg)
        self.player = player or router.Player()
        self.jobs = JobStore(ttl_s=cfg.qq.job_ttl_s)
        self.serial = SerialWorker()
        self._approve = approve
        self._abort = threading.Event()

    # ---------------------------------------------------------------- helpers
    def _device_name(self, output: str) -> str:
        if output not in OUTPUTS:
            raise errors.LadyError(errors.INVALID_INPUT, f"output 只能是 {sorted(OUTPUTS)}")
        return self.cfg.audio.speakers if output == "speakers" else self.cfg.audio.virtual_cable

    def _synthesize(self, text: str, emotion: str) -> tuple[str, dict]:
        t = validate_spoken_text(text, self.cfg.tts.max_text_chars)
        instruct = self.persona.instruct_for(emotion)
        audio_id = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
        out = self.cfg.outputs_dir / f"{audio_id}.wav"
        res = self.engine.synthesize(t, instruct, out)
        info = res.to_dict()
        info.update({"audio_id": audio_id, "text": t, "emotion": emotion})
        return audio_id, info

    def cleanup_outputs(self) -> int:
        cutoff = time.time() - self.cfg.audio.output_retention_hours * 3600
        n = 0
        for f in self.cfg.outputs_dir.glob("*.wav"):
            if f.stat().st_mtime < cutoff:
                f.unlink(missing_ok=True)
                n += 1
        self.jobs.purge()
        return n

    def housekeeping(self) -> None:
        if not self.serial.busy:
            self.engine.maybe_unload_idle()
        self.cleanup_outputs()

    # ------------------------------------------------------------------ tools
    def get_persona(self) -> dict:
        return errors.ok("Claude 大小姐人格规范（可直接粘贴 prompt_markdown 到 Claude Project 指令）",
                         persona=self.persona.describe())

    def get_status(self) -> dict:
        devices = {}
        for out in sorted(OUTPUTS):
            name = self._device_name(out)
            try:
                d = router.resolve_device(name)
                devices[out] = {"configured": name or "(系统默认)", "resolved": d["name"], "host_api": d["host_api"]}
            except errors.LadyError as e:
                devices[out] = {"configured": name, "error": e.code, "message": e.message}
            except Exception as e:  # noqa: BLE001  (e.g. PortAudio missing)
                devices[out] = {"configured": name, "error": errors.DEVICE_NOT_FOUND, "message": str(e)}
        try:
            qq = self.adapter.availability()
        except Exception as e:  # noqa: BLE001
            qq = {"available": False, "reason": str(e)}
        return errors.ok(
            "状态",
            tts=self.engine.status(),
            devices=devices,
            qq={**qq, "send_enabled": self.cfg.qq.send_enabled, "group_whitelist": self.cfg.qq.group_whitelist},
            current_task=self.serial.current,
            playing=self.player.current,
            active_jobs=self.jobs.active(),
        )

    def list_audio_devices(self) -> dict:
        try:
            devs = router.list_devices()
        except Exception as e:  # noqa: BLE001
            raise errors.LadyError(errors.DEVICE_NOT_FOUND, f"无法查询音频设备：{e}") from e
        return errors.ok(f"{len(devs)} 个输出设备（ID 仅本次有效，配置请用名称）", devices=devs,
                         configured={o: self._device_name(o) or "(系统默认)" for o in sorted(OUTPUTS)})

    def generate_voice(self, text: str, emotion: str = "composed") -> dict:
        with self.serial.run("generate_voice"):
            audio_id, info = self._synthesize(text, emotion)
        return errors.ok("已合成语音文件（未播放、未发送）", status="generated", **info)

    def speak(self, text: str, emotion: str = "composed", output: str = "speakers") -> dict:
        device = self._device_name(output)
        router.resolve_device(device)  # fail fast before spending time on synthesis
        self._abort.clear()
        with self.serial.run("speak"):
            audio_id, info = self._synthesize(text, emotion)
            if self._abort.is_set():
                return errors.fail(errors.CANCELLED, "合成后已被 stop_audio 取消，未播放", status="cancelled", **info)
            pb = self.player.play_file(Path(info["path"]), device)
        status = "played" if pb.completed else "stopped"
        msg = "已在本地播放（仅播放，未发送到任何聊天）" if pb.completed else "播放被中途停止"
        return errors.ok(msg, status=status, playback=pb.to_dict(), **info)

    def stop_audio(self) -> dict:
        self._abort.set()
        was = self.player.stop()
        return errors.ok("已停止播放" if was else "当前没有在播放", status="stopped", was_playing=was)

    # --------------------------------------------------------------- QQ flow
    def _check_group(self, group: str) -> str:
        g = (group or "").strip()
        if g not in self.cfg.qq.group_whitelist:
            raise errors.LadyError(errors.TARGET_MISMATCH, f"群 '{g}' 不在本地白名单中（qq.group_whitelist），拒绝",
                                   whitelist=self.cfg.qq.group_whitelist)
        return g

    def prepare_qq_voice(self, group: str, text: str, emotion: str = "composed") -> dict:
        g = self._check_group(group)
        with self.serial.run("prepare_qq_voice"):
            audio_id, info = self._synthesize(text, emotion)
        limit = getattr(self.adapter, "max_duration_s", None)
        if limit and info["duration_s"] > limit:
            raise errors.LadyError(errors.INVALID_INPUT,
                                   f"合成语音 {info['duration_s']:.1f}s 超过 QQ 语音上限 {limit:.0f}s，请缩短文本")
        job = self.jobs.create("qq_voice", group=g, audio_id=audio_id, audio_path=info["path"],
                               text=info["text"], duration_s=info["duration_s"], emotion=emotion,
                               voice_version=info["voice_version"], temporary_voice=info["temporary_voice"])
        warn = None if self.cfg.qq.send_enabled else "发送开关关闭（qq.send_enabled=false），send_qq_voice 将被拒绝"
        return errors.ok("已准备待发送任务（尚未发送）。需调用 send_qq_voice 并由主人在本地窗口确认。",
                         status="prepared", job_id=job.id, group=g, preview_text=info["text"],
                         duration_s=info["duration_s"], audio_id=audio_id, audio_path=info["path"],
                         expires_in_s=self.cfg.qq.job_ttl_s, warning=warn)

    def send_qq_voice(self, job_id: str) -> dict:
        if not self.cfg.qq.send_enabled:
            raise errors.LadyError(errors.SEND_DISABLED, "发送功能在本地配置中关闭（qq.send_enabled=false）")
        job = self.jobs.get(job_id)
        if job.kind != "qq_voice":
            raise errors.LadyError(errors.INVALID_INPUT, "不是 QQ 语音任务")
        self._check_group(job.data["group"])  # whitelist may have changed since prepare
        av = self.adapter.availability()
        if not av.get("available"):
            raise errors.LadyError(errors.QQ_NOT_AVAILABLE, av.get("reason", "QQ 不可用"), qq=av)
        # Atomic one-shot claim: a second call for the same job fails here.
        self.jobs.transition(job_id, "prepared", "awaiting_approval")
        payload = {
            "job_id": job.id, "group": job.data["group"], "text": job.data["text"],
            "duration_s": job.data["duration_s"], "voice": job.data["voice_version"],
            "temporary_voice": job.data["temporary_voice"], "audio_path": job.data["audio_path"],
            "preview_device": self.cfg.audio.speakers,
            "method": getattr(self.adapter, "method_label", "QQ 原生语音"),
        }
        decision = (self._approve or _default_approve)(payload, self.cfg.qq.approval_timeout_s)
        if decision != "send":
            status = "timeout" if decision == "timeout" else "rejected"
            self.jobs.finish(job_id, status)
            code = errors.APPROVAL_TIMEOUT if decision == "timeout" else errors.CANCELLED
            return errors.fail(code, "主人未确认发送，任务已作废（未发送）", status=status, job_id=job_id)
        try:
            self.jobs.transition(job_id, "awaiting_approval", "sending")
        except errors.LadyError:  # cancelled/expired while the window was open
            return errors.fail(errors.CANCELLED, "任务在确认期间被取消或过期，未发送", status="cancelled", job_id=job_id)
        self._abort.clear()
        cable = self.cfg.audio.virtual_cable

        def play(path: Path):
            pb = self.player.play_file(path, cable)
            if not pb.completed or self._abort.is_set():
                raise errors.LadyError(errors.CANCELLED, "录制期间播放被停止，已放弃发送")
            return pb

        try:
            with self.serial.run("send_qq_voice", wait_s=10):
                outcome = self.adapter.send_voice(job.data["group"], Path(job.data["audio_path"]),
                                                  job.data["duration_s"], play)
        except errors.LadyError as e:
            self.jobs.finish(job_id, "failed", error=e.code)
            return e.to_result() | {"job_id": job_id, "status": "failed"}
        if outcome.status == "handoff":
            # Manual assist: we sent nothing. Never counted as a native voice success.
            self.jobs.finish(job_id, "handed_off", detail=outcome.detail)
            return errors.ok(outcome.detail, status="manual_handoff", job_id=job_id, method=outcome.method,
                             group=job.data["group"], native_voice=False, **(outcome.extra or {}))
        if outcome.verified and outcome.status == "sent":
            self.jobs.finish(job_id, "sent", detail=outcome.detail)
            return errors.ok(outcome.detail, status="sent", job_id=job_id, method=outcome.method,
                             group=job.data["group"])
        self.jobs.finish(job_id, "unverified", detail=outcome.detail)
        return errors.fail(errors.SEND_UNVERIFIED, f"无法确认是否发送成功：{outcome.detail}（不会自动重试）",
                           status="unverified", job_id=job_id)

    def cancel_job(self, job_id: str) -> dict:
        job = self.jobs.get(job_id)
        if job.status == "sending":
            self._abort.set()
            self.player.stop()
            return errors.ok("已请求中止正在进行的录制/播放；适配器会放弃发送", status="cancelling", job_id=job_id)
        self.jobs.cancel(job_id)
        return errors.ok("任务已取消（未发送）", status="cancelled", job_id=job_id)


def _default_approve(payload: dict, timeout_s: float) -> str:
    from .approval import request_approval

    return request_approval(payload, timeout_s)
