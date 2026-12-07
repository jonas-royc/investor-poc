#!/usr/bin/env node
// Manage Nordhavn Investor Portal login accounts (session cookie / HTTP Basic auth), stored in data/users.json.
//
//   npm run user -- add <username> [--role admin|investor] [--investor <investorId>] [--name "Display Name"]
//                                        create a user (prompts for a password). Missing role = admin.
//   npm run user -- role <username> --role admin|investor [--investor <investorId>]   change role / investor link
//   npm run user -- passwd <username>    change a password
//   npm run user -- remove <username>    delete a user (their agents and runs stay on disk)
//   npm run user -- list
//
// Non-interactive: pipe the password on stdin, e.g.  echo "$PW" | npm run user -- add alice
// Hashing must match src/lib/users.ts.
import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

const DATA_DIR = process.env.INVESTOR_PORTAL_DATA_DIR ?? path.join(process.cwd(), "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const USERNAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function load() {
  try {
    return JSON.parse(readFileSync(USERS_FILE, "utf8")).users ?? [];
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

function save(users) {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${USERS_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ users }, null, 2), { mode: 0o600 });
  renameSync(tmp, USERS_FILE);
}

function hash(password) {
  const salt = randomBytes(16);
  return { salt: salt.toString("base64"), hash: scryptSync(password, salt, 64, SCRYPT).toString("base64") };
}

async function readPassword(label) {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0];
  }
  const ask = (q) =>
    new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
      rl._writeToOutput = (s) => {
        if (s.startsWith(q)) rl.output.write(q);
      };
      rl.question(q, (answer) => {
        rl.close();
        process.stdout.write("\n");
        resolve(answer);
      });
    });
  const first = await ask(`${label}: `);
  const second = await ask("Repeat password: ");
  if (first !== second) fail("Passwords don't match.");
  return first;
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const role = flag("role");
const investorId = flag("investor");
const displayName = flag("name");
if (role && role !== "admin" && role !== "investor") fail("--role must be admin or investor");
if (role === "investor" && !investorId) fail("An investor login needs --investor <investorId> (e.g. inv_lindqvist)");
const [cmd, rawName] = argv;
const username = rawName?.toLowerCase();
const users = load();
const needName = () => {
  if (!username || !USERNAME_RE.test(username)) {
    fail("Usernames use lowercase letters, digits and dashes (max 32 characters), e.g. alice or ops-team.");
  }
};

switch (cmd) {
  case "add": {
    needName();
    if (users.some((u) => u.username === username)) fail(`User ${username} already exists. Use passwd to change the password.`);
    const password = await readPassword(`Password for ${username}`);
    if (password.length < 10) fail("Use a password of at least 10 characters.");
    users.push({ username, ...hash(password), createdAt: new Date().toISOString(), role: role ?? "admin", ...(role === "investor" ? { investorId } : {}), ...(displayName ? { name: displayName } : {}) });
    save(users);
    console.log(`Added ${username} (${role ?? "admin"}${role === "investor" ? ` of ${investorId}` : ""}).`);
    break;
  }
  case "passwd": {
    needName();
    const user = users.find((u) => u.username === username);
    if (!user) fail(`No user ${username}.`);
    const password = await readPassword(`New password for ${username}`);
    if (password.length < 10) fail("Use a password of at least 10 characters.");
    Object.assign(user, hash(password));
    save(users);
    console.log(`Changed the password for ${username}.`);
    break;
  }
  case "role": {
    needName();
    const user = users.find((u) => u.username === username);
    if (!user) fail(`No user ${username}.`);
    if (!role) fail("Pass --role admin|investor");
    user.role = role;
    if (role === "investor") user.investorId = investorId;
    else delete user.investorId;
    if (displayName) user.name = displayName;
    save(users);
    console.log(`${username} is now ${role}${role === "investor" ? ` of ${investorId}` : ""}.`);
    break;
  }
  case "remove": {
    needName();
    if (!users.some((u) => u.username === username)) fail(`No user ${username}.`);
    save(users.filter((u) => u.username !== username));
    console.log(`Removed ${username}. Their agents and runs are still in data/.`);
    break;
  }
  case "list":
    if (!users.length) console.log("No users yet. Add one with: npm run user -- add <username>");
    for (const u of users) console.log(`${u.username}\t${u.role ?? "admin"}${u.investorId ? ` (${u.investorId})` : ""}\t${u.name ?? ""}\tcreated ${u.createdAt.slice(0, 10)}`);
    break;
  default:
    console.log("Usage: npm run user -- add <username> [--role admin|investor] [--investor <investorId>] [--name <display name>]\n       npm run user -- passwd|remove <username>\n       npm run user -- role <username> --role admin|investor [--investor <id>]\n       npm run user -- list");
    process.exit(cmd ? 1 : 0);
}
