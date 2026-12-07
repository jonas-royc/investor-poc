import "server-only";
import { execFile, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./users";

// The image is shared with fund-accounting-poc (identical Dockerfile in ./sandbox), so both apps on one host use one image.
export const SANDBOX_IMAGE = process.env.SANDBOX_IMAGE || "fund-accounting-sandbox:1";
const SANDBOX_ROOT = path.join(DATA_DIR, "sandbox");
const DOCKERFILE_DIR = path.join(process.cwd(), "sandbox");
// Our own label and container names: on startup this app removes leftover containers with LABEL, so it must never
// match the containers of another app sharing the Docker daemon (fund-accounting-poc uses fund-accounting.sandbox=1).
const LABEL = "investor-portal.sandbox=1";
/** Per-process address-space cap inside the container. Docker --memory is not enforced on hosts booted with
 *  cgroup_disable=memory (Raspberry Pi OS default), so this keeps a runaway script from exhausting host RAM. */
const PROCESS_MEMORY_KB = 2 * 1024 * 1024;
const EXEC_TIMEOUT_SEC = 120;
const MAX_STREAM_CHARS = 10_000;

const MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".csv": "text/csv",
  ".json": "application/json",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".html": "text/html",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
export const mediaTypeFor = (file: string) => MEDIA_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
export const isImage = (mediaType: string) => mediaType.startsWith("image/");

function run(cmd: string, args: string[], opts: { timeoutMs?: number; input?: string } = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          killed = true;
          child.kill("SIGKILL");
        }, opts.timeoutMs)
      : undefined;
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: stderr + String(err) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: killed ? 137 : (code ?? 1), stdout, stderr });
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

export interface SandboxStatus {
  dockerAvailable: boolean;
  imageReady: boolean;
  error?: string;
}

export async function sandboxStatus(): Promise<SandboxStatus> {
  // `docker info --format` exits 0 even when the daemon is unreachable or access is denied (Docker 26), so ask for the
  // server version and require an answer.
  const info = await run("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 8000 });
  if (info.code !== 0 || !info.stdout.trim()) {
    const denied = /permission denied/i.test(info.stderr);
    return {
      dockerAvailable: false,
      imageReady: false,
      error: denied
        ? "The server user may not use Docker (add it to the docker group and restart the service)."
        : "Docker is not running. Start Docker to enable code execution.",
    };
  }
  const img = await run("docker", ["image", "inspect", SANDBOX_IMAGE], { timeoutMs: 8000 });
  return { dockerAvailable: true, imageReady: img.code === 0 };
}

const g = globalThis as unknown as { __sandboxBuild?: Promise<void>; __sandboxCleaned?: boolean };

/** Build the image on first use, and remove containers orphaned by a previous server process. */
export async function ensureSandboxReady(): Promise<void> {
  const status = await sandboxStatus();
  if (!status.dockerAvailable) throw new Error(status.error);
  if (!g.__sandboxCleaned) {
    g.__sandboxCleaned = true;
    const ps = await run("docker", ["ps", "-aq", "--filter", `label=${LABEL}`]);
    const ids = ps.stdout.split("\n").filter(Boolean);
    if (ids.length) await run("docker", ["rm", "-f", ...ids]);
  }
  if (status.imageReady) return;
  g.__sandboxBuild ??= (async () => {
    const res = await run("docker", ["build", "-q", "-t", SANDBOX_IMAGE, DOCKERFILE_DIR], { timeoutMs: 15 * 60_000 });
    if (res.code !== 0) throw new Error(`Building the sandbox image failed: ${res.stderr.slice(-800)}`);
  })().finally(() => {
    g.__sandboxBuild = undefined;
  });
  await g.__sandboxBuild;
}

export interface SandboxFile {
  path: string;
  size: number;
  mediaType: string;
}

export interface SandboxExecResult {
  exitCode: number;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  /** Files created or modified by this execution (relative to /work). */
  files: SandboxFile[];
}

const clip = (s: string) => (s.length > MAX_STREAM_CHARS ? `${s.slice(0, MAX_STREAM_CHARS)}\n… (truncated, ${s.length} chars)` : s);

/** Resolve a user/agent-supplied relative path inside the session folder, refusing anything that escapes it. */
export function safeJoin(root: string, rel: string): string {
  root = path.resolve(root); // Area D fix: a relative INVESTOR_PORTAL_DATA_DIR (e.g. data-d) made every path "escape"
  const cleaned = rel.replace(/^\/?work\/?/, "").replace(/^\/+/, "");
  const full = path.resolve(root, cleaned);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error(`Path escapes the sandbox: ${rel}`);
  return full;
}

export function sessionDir(runId: string) {
  return safeJoin(SANDBOX_ROOT, runId);
}

async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  async function walk(d: string) {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name === ".cells" || e.name.startsWith(".")) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) {
        const st = await fs.stat(full);
        out.set(path.relative(dir, full), `${st.size}:${st.mtimeMs}`);
      }
    }
  }
  await walk(dir);
  return out;
}

/**
 * One isolated container per agent run. The run's session folder is mounted at /work so files persist
 * between executions (Python variables do not). The container has no network access.
 */
export class SandboxSession {
  readonly dir: string;
  private readonly container: string;
  private started: Promise<void> | null = null;
  private cell = 0;

  constructor(readonly runId: string) {
    this.dir = sessionDir(runId);
    this.container = `investor-portal-${runId}`.replace(/[^a-zA-Z0-9_.-]/g, "-");
  }

  private start(): Promise<void> {
    this.started ??= (async () => {
      await ensureSandboxReady();
      await fs.mkdir(path.join(this.dir, "output"), { recursive: true });
      await fs.mkdir(path.join(this.dir, ".cells"), { recursive: true });
      const uid = process.getuid?.() ?? 1000;
      const gid = process.getgid?.() ?? 1000;
      const res = await run(
        "docker",
        [
          "run", "-d", "--rm",
          "--name", this.container,
          "--label", LABEL,
          "--network", "none",
          "--read-only",
          "--tmpfs", "/tmp:rw,size=256m",
          "--memory", "1g", "--memory-swap", "1g",
          "--cpus", "1.5",
          "--pids-limit", "128",
          "--cap-drop", "ALL",
          "--security-opt", "no-new-privileges",
          "--user", `${uid}:${gid}`,
          "-v", `${this.dir}:/work`,
          "-w", "/work",
          SANDBOX_IMAGE,
          "sleep", "infinity",
        ],
        { timeoutMs: 60_000 },
      );
      if (res.code !== 0) throw new Error(`Could not start sandbox container: ${res.stderr.trim()}`);
    })();
    this.started.catch(() => (this.started = null));
    return this.started;
  }

  async writeFiles(files: { path: string; content: string }[]) {
    await fs.mkdir(this.dir, { recursive: true });
    for (const f of files) {
      const full = safeJoin(this.dir, f.path);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, f.content, "utf8");
    }
  }

  async runPython(code: string): Promise<SandboxExecResult> {
    await this.start();
    const before = await snapshot(this.dir);
    const name = `cell_${String(++this.cell).padStart(3, "0")}.py`;
    await fs.writeFile(path.join(this.dir, ".cells", name), code, "utf8");
    const res = await run(
      "docker",
      [
        "exec", this.container,
        "timeout", "-s", "KILL", String(EXEC_TIMEOUT_SEC),
        "sh", "-c", `ulimit -v ${PROCESS_MEMORY_KB} && exec python /work/.cells/${name}`,
      ],
      { timeoutMs: (EXEC_TIMEOUT_SEC + 15) * 1000 },
    );
    const after = await snapshot(this.dir);
    const files: SandboxFile[] = [];
    for (const [rel, sig] of after) {
      if (before.get(rel) !== sig) {
        files.push({ path: rel, size: Number(sig.split(":")[0]), mediaType: mediaTypeFor(rel) });
      }
    }
    return {
      exitCode: res.code,
      timedOut: res.code === 137,
      stdout: clip(res.stdout),
      stderr: clip(res.stderr),
      files: files.sort((a, b) => a.path.localeCompare(b.path)),
    };
  }

  async readFile(rel: string): Promise<Buffer> {
    return fs.readFile(safeJoin(this.dir, rel));
  }

  async stop() {
    if (!this.started) return;
    await new Promise<void>((resolve) => execFile("docker", ["rm", "-f", this.container], () => resolve()));
    this.started = null;
  }
}

/** Remove every run's sandbox folder (demo reset). */
export async function clearSandboxes() {
  await fs.rm(SANDBOX_ROOT, { recursive: true, force: true });
}

/** List every file a run produced (for the run page). */
export async function listSessionFiles(runId: string): Promise<SandboxFile[]> {
  const dir = sessionDir(runId);
  const snap = await snapshot(dir);
  return [...snap.entries()]
    .map(([rel, sig]) => ({ path: rel, size: Number(sig.split(":")[0]), mediaType: mediaTypeFor(rel) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function readSessionFile(runId: string, rel: string): Promise<{ data: Buffer; mediaType: string } | null> {
  try {
    const data = await fs.readFile(safeJoin(sessionDir(runId), rel));
    return { data, mediaType: mediaTypeFor(rel) };
  } catch {
    return null;
  }
}
