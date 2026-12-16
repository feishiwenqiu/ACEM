// The built-in vector characters by model name (see BUILTIN_MODELS in src/models.ts).
import { claudeChan } from './claude-chan';
import { claudeChibi } from './claude-chibi';
import type { Art } from './rig';

export const VECTOR_ARTS: Record<string, Art> = {
  'claude-chan': claudeChan,
  'claude-chibi': claudeChibi,
};

export { createVectorCharacter } from './rig';
