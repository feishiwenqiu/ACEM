import json
import urllib.request

from claude_lady.control import persist_device, start_control_server

from .conftest import ROOT, make_cfg


def test_persist_device_rewrites_only_that_key(project):
    (project / "config" / "config.toml").write_text(
        (ROOT / "config" / "config.example.toml").read_text(encoding="utf-8"), encoding="utf-8")
    cfg = make_cfg(project)
    assert persist_device(cfg, "speakers", '扬声器 (Realtek "HD")')
    text = (project / "config" / "config.toml").read_text(encoding="utf-8")
    assert 'speakers = "扬声器 (Realtek \\"HD\\")"' in text
    assert 'virtual_cable = "CABLE Input"' in text
    import tomllib

    assert tomllib.loads(text)["audio"]["speakers"] == '扬声器 (Realtek "HD")'


def test_control_requires_token_and_has_no_send(make_service):
    svc = make_service()
    srv = start_control_server(lambda: svc, svc.cfg, port=0)
    port = srv.server_address[1]
    info = json.loads((svc.cfg.data_dir / "control.json").read_text())
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/status")
        try:
            urllib.request.urlopen(req, timeout=5)
            raise AssertionError("expected 403")
        except urllib.error.HTTPError as e:
            assert e.code == 403
        ok = urllib.request.Request(f"http://127.0.0.1:{port}/status", headers={"X-Lady-Token": info["token"]})
        assert json.loads(urllib.request.urlopen(ok, timeout=5).read())["status"] == "ok"
        bad = urllib.request.Request(f"http://127.0.0.1:{port}/send", data=b"{}", method="POST",
                                     headers={"X-Lady-Token": info["token"]})
        try:
            urllib.request.urlopen(bad, timeout=5)
            raise AssertionError("expected 404")
        except urllib.error.HTTPError as e:
            assert e.code == 404
    finally:
        srv.shutdown()
