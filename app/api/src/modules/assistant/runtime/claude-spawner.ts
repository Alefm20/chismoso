import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';

// Frontera inyectable: los tests sustituyen el subproceso por uno falso y
// nunca lanzan Claude de verdad.
export interface ClaudeChild {
  stdout: Readable;
  stderr: Readable;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: 'close', listener: (code: number | null) => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
}

export type ClaudeSpawner = (
  command: string,
  args: string[],
  // `input` es el prompt: se escribe en stdin y se cierra (nunca va en argv).
  options: { env: Record<string, string>; cwd: string; input: string },
) => ClaudeChild;

export const CLAUDE_SPAWNER = Symbol('CLAUDE_SPAWNER');

// Se lanza en su propio grupo de procesos (detached) y kill() señala al grupo
// entero: así no queda huérfano el servidor MCP que lanza Claude.
export const nodeClaudeSpawner: ClaudeSpawner = (command, args, options) => {
  const child = spawn(command, args, {
    env: options.env,
    cwd: options.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  });
  child.stdin.on('error', () => undefined); // EPIPE si Claude muere antes de leer
  child.stdin.end(options.input);
  const killChild = child.kill.bind(child);
  child.kill = (signal?: NodeJS.Signals | number) => {
    if (child.pid) {
      try {
        process.kill(-child.pid, signal ?? 'SIGTERM');
        return true;
      } catch {
        // el grupo ya no existe: probamos con el hijo directo
      }
    }
    return killChild(signal);
  };
  return child;
};
