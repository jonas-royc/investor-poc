import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { UIMessage } from "ai";
import { DATA_DIR, USERNAME_RE } from "./users";

const CHATS_DIR = path.join(DATA_DIR, "chats");
const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/;

export interface StoredChat {
  id: string;
  title?: string;
  updatedAt: string;
  messages: UIMessage[];
}

function chatFile(user: string, id: string) {
  if (!USERNAME_RE.test(user)) throw new Error(`Invalid user: ${user}`);
  if (!SAFE_ID.test(id)) throw new Error(`Invalid chat id: ${id}`);
  return path.join(CHATS_DIR, `${user}__${id}.json`);
}

export async function getChat(user: string, id: string): Promise<StoredChat | null> {
  try {
    return JSON.parse(await fs.readFile(chatFile(user, id), "utf8")) as StoredChat;
  } catch {
    return null;
  }
}

export async function saveChat(user: string, chat: StoredChat) {
  const file = chatFile(user, chat.id);
  await fs.mkdir(CHATS_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(chat), "utf8");
  await fs.rename(tmp, file);
}

export async function listChats(user: string): Promise<Omit<StoredChat, "messages">[]> {
  let files: string[] = [];
  try {
    files = await fs.readdir(CHATS_DIR);
  } catch {
    return [];
  }
  const mine = files.filter((f) => f.startsWith(`${user}__`) && f.endsWith(".json"));
  const chats = await Promise.all(mine.map((f) => getChat(user, f.slice(user.length + 2, -5))));
  return chats
    .filter((c): c is StoredChat => Boolean(c))
    .map(({ messages: _m, ...c }) => c)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteChat(user: string, id: string) {
  await fs.rm(chatFile(user, id), { force: true });
}
