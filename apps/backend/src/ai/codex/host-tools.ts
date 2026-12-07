// THE HOST'S LOOKUP TOOLS ON CODEX (ai/provider.ts `AgentRunSpec.lookups`; docs/CLAUDE-REVIEW.md § Peers).
//
// A Codex run reaches tools only through Ensemble's workspace MCP server, a process Codex starts. The
// lookup tools (other PRs, a file at a ref) must run IN THE HOST, with the reader's token, never in that
// child and never in the agent. So, per run, the host opens a PRIVATE SOCKET (a Unix socket in a fresh
// 0700 folder, or a Windows named pipe with a random name) that answers exactly the run's lookup tools,
// and hands its address and a random token to the workspace server on its command line. The server
// lists the host's tools beside its own file tools and forwards each call; the answer comes back as text.
//
//   one request per connection, one JSON line each way:
//     {"token":"…","op":"list"}                       → {"tools":[{name,description,inputSchema}]}
//     {"token":"…","op":"call","name":"…","args":{}}  → {"text":"…","isError":true?}
//
// ⚠ Built-ins only (`node:`): the client half runs inside the workspace server, whose entry may import
//   nothing else (scripts/build-release.mjs asserts it).
// ⚠ The socket answers ONLY this run's tools, ONLY with the token, and closes when the run ends. A wrong
//   token, an unknown tool or a malformed line gets an error answer and nothing runs. What a tool may read
//   is decided by its own handler (the allow-list, the caps), never here.
// ⚠ The PreToolUse hook (hook-rule.ts) allows these names under `mcp__workspace__` like the file tools.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** One tool as the host lists it (the MCP `tools/list` entry). */
export interface HostToolDef {
  name: string;
  description: string;
  inputSchema: unknown;
}

/** What the host runs for a call. */
export interface HostToolHandler extends HostToolDef {
  handle(args: unknown): Promise<{ text: string; isError?: boolean }>;
}

export interface HostToolAddress {
  socket: string;
  token: string;
}

const MAX_LINE = 256 * 1024;
/** One call's answer may take this long (GitHub reads); the client gives up after it. */
export const HOST_TOOL_TIMEOUT_MS = 60_000;

const sameToken = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Open the run's socket. `close()` stops it and removes its folder. */
export async function startHostToolServer(tools: readonly HostToolHandler[]): Promise<HostToolAddress & { close(): Promise<void> }> {
  const token = randomBytes(24).toString('hex');
  let dir: string | null = null;
  let socket: string;
  if (process.platform === 'win32') {
    socket = `\\\\.\\pipe\\ensemble-host-tools-${randomBytes(12).toString('hex')}`;
  } else {
    // mkdtemp makes the folder 0700: only this user can reach the socket inside it.
    dir = mkdtempSync(join(tmpdir(), 'ens-ht-'));
    socket = join(dir, 's');
  }
  const byName = new Map(tools.map((t) => [t.name, t]));
  const server: Server = createServer((conn) => {
    let buf = '';
    let done = false;
    const answer = (v: unknown): void => {
      if (done) return;
      done = true;
      conn.end(`${JSON.stringify(v)}\n`);
    };
    conn.setEncoding('utf8');
    conn.on('error', () => {});
    conn.on('data', (chunk: string) => {
      if (done) return;
      buf += chunk;
      if (buf.length > MAX_LINE) return answer({ text: 'Request too large.', isError: true });
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      let msg: { token?: unknown; op?: unknown; name?: unknown; args?: unknown };
      try {
        msg = JSON.parse(buf.slice(0, nl)) as typeof msg;
      } catch {
        return answer({ text: 'Malformed request.', isError: true });
      }
      if (typeof msg.token !== 'string' || !sameToken(msg.token, token)) return answer({ text: 'Refused.', isError: true });
      if (msg.op === 'list') {
        return answer({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
      }
      const tool = msg.op === 'call' && typeof msg.name === 'string' ? byName.get(msg.name) : undefined;
      if (!tool) return answer({ text: 'Unknown tool.', isError: true });
      tool.handle(msg.args).then(
        (r) => answer({ text: r.text, ...(r.isError ? { isError: true } : {}) }),
        () => answer({ text: `The ${tool.name} call failed.`, isError: true }),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socket, () => resolve());
  });
  return {
    socket,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          if (dir) rmSync(dir, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

/** One request to the host (the workspace server's half). Rejects on a timeout or a broken socket. */
export function hostToolRequest(addr: HostToolAddress, body: Record<string, unknown>, timeoutMs = HOST_TOOL_TIMEOUT_MS): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const c = connect(addr.socket);
    let buf = '';
    const timer = setTimeout(() => {
      c.destroy();
      reject(new Error('timeout'));
    }, timeoutMs);
    c.setEncoding('utf8');
    c.on('connect', () => c.write(`${JSON.stringify({ ...body, token: addr.token })}\n`));
    c.on('data', (chunk: string) => {
      buf += chunk;
      if (buf.length > 4 * 1024 * 1024) {
        c.destroy();
        clearTimeout(timer);
        reject(new Error('answer too large'));
      }
    });
    c.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(buf.trim()));
      } catch (e) {
        reject(e);
      }
    });
    c.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}
