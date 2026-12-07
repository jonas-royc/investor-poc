import { createAgentUIStreamResponse, type UIMessage } from "ai";
import { saveChat } from "@/lib/chats";
import { createCopilot, type CopilotPageContext } from "@/lib/copilot";
import { cookieValue, userRole, VIEW_AS_COOKIE } from "@/lib/users";
import { errorMessage } from "@/lib/mcp";
import { rememberOrigin } from "@/lib/origin";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

function titleFrom(messages: UIMessage[]): string | undefined {
  const first = messages.find((m) => m.role === "user");
  const text = first?.parts.find((p) => p.type === "text");
  return text && "text" in text ? text.text.slice(0, 80) : undefined;
}

/**
 * The copilot chat (AI SDK UI stream). Body: { messages, chatId, context? }. The persona follows the signed-in
 * user's role: admins get Advisor Copilot, investors get Investor Copilot ("Ask Nordhavn AI", investor-scoped).
 * The response carries `x-copilot-persona: advisor|investor`.
 */
export async function POST(req: Request) {
  rememberOrigin(req);
  const user = await currentUser();
  if (!user) return unauthorized();
  const { messages, chatId, context } = (await req.json()) as { messages: UIMessage[]; chatId: string; context?: CopilotPageContext };
  // Page context from the client (what's on screen). The impersonation target comes from the server-side cookie only.
  const pageContext: CopilotPageContext = { ...(context ?? {}), viewAsInvestorId: undefined };
  if (userRole(user) === "admin") pageContext.viewAsInvestorId = cookieValue(req.headers.get("cookie"), VIEW_AS_COOKIE) ?? undefined;
  let copilot: Awaited<ReturnType<typeof createCopilot>>;
  try {
    copilot = await createCopilot(user, chatId, pageContext);
  } catch (err) {
    return Response.json({ error: errorMessage(err) }, { status: 500 });
  }
  req.signal.addEventListener("abort", () => void copilot.close());
  const res = await createAgentUIStreamResponse({
    agent: copilot.agent,
    uiMessages: messages,
    abortSignal: req.signal,
    originalMessages: messages,
    sendReasoning: true,
    onError: (error) => {
      void copilot.close();
      return errorMessage(error);
    },
    onFinish: async ({ messages: all }) => {
      await copilot.close();
      await saveChat(user, { id: chatId, title: titleFrom(all), updatedAt: new Date().toISOString(), messages: all });
    },
  });
  res.headers.set("x-copilot-persona", copilot.persona);
  return res;
}
