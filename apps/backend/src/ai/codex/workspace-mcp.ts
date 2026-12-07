// LIMN'S WORKSPACE MCP SERVER — how a Codex agent reads code with its shell OFF (docs/CODEX-PLAN.md
// § 3.3, CODEX-SPIKE.md § 2). Codex starts it per run as a stdio child process (`mcp_servers.
// workspace`), with the run's read roots on its command line; its three tools (`workspace-files.ts`)
// refuse every path outside them, so it IS the read half of the path guard. The PreToolUse hook
// (`hook.ts`) repeats the check before each call reaches it, and denies every other MCP server.
//
// WHY A HAND-ROLLED JSON-RPC LOOP, NOT `@modelcontextprotocol/sdk`. The server is its OWN process,
// started by Codex, not by Limn: it cannot be handed the SDK `ai/runtime.ts` loaded, and loading it
// again there would (a) make a Codex-only install also download the MCP SDK + zod into the AI
// runtime, (b) put a second value-importer of an AI package next to `ai/runtime.ts` (CLAUDE.md
// forbids it; the release build greps for it), and (c) add the SDK's start-up to EVERY run. The
// protocol slice Codex uses is five methods over newline-delimited JSON (`initialize`,
// `notifications/initialized`, `tools/list`, `tools/call`, `ping`) — the spike's server spoke
// exactly this to Codex 0.164. So the entry imports nothing but `node:` built-ins and relative
// files, which scripts/build-release.mjs asserts.
//
// ⚠ Codex needs `default_tools_approval_mode="approve"` on this server under
// `approval_policy="never"`, or every call fails "requires approval" — `workspaceMcpConfig` sets it.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { helperCommand } from './entry.js';
import { hostToolRequest, type HostToolAddress, type HostToolDef } from './host-tools.js';
import type { CodexMcpConfig } from './types.js';
import { createWorkspaceTools, ToolRefusal, WORKSPACE_TOOL_DEFS, type WorkspaceTools } from './workspace-files.js';

export const WORKSPACE_MCP_ID = 'workspace' as const;
const SERVER_INFO = { name: 'limn-workspace', version: '1.0.0' };
const DEFAULT_PROTOCOL = '2025-06-18';
const MAX_LINE_CHARS = 1024 * 1024;

/**
 * The `mcp_servers.workspace` entry for one run: Node + the entry script + `--read <root>` per read
 * root. `opts.logFile` makes the server append one JSON line per tool call (tests, the live check).
 */
export function workspaceMcpConfig(
  roots: { read: string[]; write: string[] },
  opts: { logFile?: string; host?: HostToolAddress } = {},
): CodexMcpConfig {
  if (roots.read.length === 0) throw new Error('workspaceMcpConfig: a run needs at least one read root');
  const { command, args } = helperCommand('workspace-mcp-main');
  const argv = [...args];
  for (const r of roots.read) argv.push('--read', r);
  if (opts.logFile) argv.push('--log', opts.logFile);
  // THE HOST'S LOOKUP TOOLS (host-tools.ts): the run's private socket and its token.
  if (opts.host) argv.push('--host-socket', opts.host.socket, '--host-token', opts.host.token);
  return {
    id: WORKSPACE_MCP_ID,
    command,
    args: argv,
    env: {},
    default_tools_approval_mode: 'approve',
  };
}

/** Parse the entry's argv (`--read <root>`…, `--log <file>`, `--host-socket <addr> --host-token <t>`). */
export function parseServerArgv(argv: readonly string[]): { read: string[]; logFile: string | null; host: HostToolAddress | null } {
  const read: string[] = [];
  let logFile: string | null = null;
  let socket: string | null = null;
  let token: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if ((flag === '--read' || flag === '--log' || flag === '--host-socket' || flag === '--host-token') && value !== undefined) {
      if (flag === '--read') read.push(value);
      else if (flag === '--log') logFile = value;
      else if (flag === '--host-socket') socket = value;
      else token = value;
      i++;
    } else throw new Error(`workspace MCP server: unexpected argument ${JSON.stringify(flag)}`);
  }
  return { read, logFile, host: socket != null && token != null ? { socket, token } : null };
}

/** The tool definitions: the three read-only file tools. */
export function toolDefs(): unknown[] {
  return WORKSPACE_TOOL_DEFS as unknown as unknown[];
}

type JsonRpcId = string | number | null;
interface Outgoing {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string };
}

/** Answer one JSON-RPC message; null for a notification (no reply). */
export function handleMessage(tools: WorkspaceTools, msg: unknown, log: (entry: object) => void): Outgoing | null {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  }
  const m = msg as { id?: JsonRpcId; method?: unknown; params?: unknown };
  const isRequest = m.id !== undefined && m.id !== null;
  if (typeof m.method !== 'string') {
    return isRequest ? { jsonrpc: '2.0', id: m.id!, error: { code: -32600, message: 'Invalid request' } } : null;
  }
  if (!isRequest) return null; // notifications/initialized, notifications/cancelled, …
  const id = m.id!;
  const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<string, unknown>;
  switch (m.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: `Read-only access to the workspace. Relative paths start at ${tools.roots[0]}.${tools.roots.length > 1 ? ` Other readable folders: ${tools.roots.slice(1).join(', ')}.` : ''}`,
        },
      };
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: toolDefs() } };
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'resources/templates/list':
      return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      try {
        const text = tools.call(name, params.arguments);
        log({ tool: name, args: params.arguments, ok: true });
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
      } catch (e) {
        const text = e instanceof ToolRefusal ? e.message : `The ${name || 'tool'} call failed.`;
        log({ tool: name, args: params.arguments, ok: false, error: text });
        return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } };
      }
    }
    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${m.method}` } };
  }
}

/**
 * The HOST'S lookup tools (host-tools.ts), when the run has any: their definitions (asked once, then
 * kept) and the forwarding of a call. A host that cannot be reached lists nothing, so the run simply has
 * the file tools.
 */
export function hostToolBridge(host: HostToolAddress | null): {
  defs(): Promise<HostToolDef[]>;
  call(name: string, args: unknown): Promise<{ text: string; isError: boolean }>;
} {
  let defs: Promise<HostToolDef[]> | null = null;
  return {
    defs: () =>
      (defs ??=
        host == null
          ? Promise.resolve([])
          : hostToolRequest(host, { op: 'list' }, 10_000).then(
              (r) => {
                const list = (r as { tools?: unknown })?.tools;
                return Array.isArray(list) ? (list.filter((t) => t && typeof (t as HostToolDef).name === 'string') as HostToolDef[]) : [];
              },
              () => [],
            )),
    call: async (name, args) => {
      if (host == null) return { text: 'Unknown tool.', isError: true };
      try {
        const r = (await hostToolRequest(host, { op: 'call', name, args })) as { text?: unknown; isError?: unknown };
        return { text: typeof r?.text === 'string' ? r.text : `The ${name} call failed.`, isError: r?.isError === true };
      } catch {
        return { text: `The ${name} call failed.`, isError: true };
      }
    },
  };
}

/** Serve newline-delimited JSON-RPC on `input`/`output` until `input` ends. */
export function serveWorkspaceMcp(opts: {
  read: string[];
  logFile: string | null;
  host?: HostToolAddress | null;
  input: Readable;
  output: Writable;
}): Promise<void> {
  const tools = createWorkspaceTools(opts.read);
  const bridge = hostToolBridge(opts.host ?? null);
  const log = (entry: object) => {
    if (!opts.logFile) return;
    try {
      appendFileSync(opts.logFile, `${JSON.stringify({ t: Date.now(), ...entry })}\n`);
    } catch {
      /* logging never breaks a call */
    }
  };
  const send = (m: Outgoing) => opts.output.write(`${JSON.stringify(m)}\n`);
  const rl = createInterface({ input: opts.input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (line.trim() === '') return;
    if (line.length > MAX_LINE_CHARS) {
      send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } });
      return;
    }
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    // The host's tools: `tools/list` adds them after the file tools; a call by one of their names is
    // forwarded. Everything else is answered here, as before.
    const m = msg as { id?: JsonRpcId; method?: unknown; params?: { name?: unknown; arguments?: unknown } } | null;
    if (opts.host && m && typeof m === 'object' && m.id != null && (m.method === 'tools/list' || m.method === 'tools/call')) {
      const id = m.id;
      void bridge.defs().then(async (hostDefs) => {
        if (m.method === 'tools/list') {
          send({ jsonrpc: '2.0', id, result: { tools: [...toolDefs(), ...hostDefs] } });
          return;
        }
        const name = typeof m.params?.name === 'string' ? m.params.name : '';
        if (!hostDefs.some((d) => d.name === name)) {
          const reply = handleMessage(tools, msg, log);
          if (reply) send(reply);
          return;
        }
        const r = await bridge.call(name, m.params?.arguments);
        log({ tool: name, args: m.params?.arguments, ok: !r.isError, host: true });
        send({ jsonrpc: '2.0', id, result: { ...(r.isError ? { isError: true } : {}), content: [{ type: 'text', text: r.text }] } });
      });
      return;
    }
    const reply = handleMessage(tools, msg, log);
    if (reply) send(reply);
  });
  return new Promise((resolve) => rl.on('close', () => resolve()));
}
