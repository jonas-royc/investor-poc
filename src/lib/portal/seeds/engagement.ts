import "server-only";
import { audit } from "../audit";
import { db } from "../db";
import { ADVISOR, ADVISOR2, GP, SEED_ACTOR, SEED_TODAY, ago, agoIso, int, rand, sid, userAt } from "./kit";
import type { Actor, Investor, InvestorNote, Invite, MessageThread, NotificationType, OutboxKind, PortalNotification, Proposal } from "../types";
import { quarterEnd, addDays } from "../util";
import { OPP } from "./opportunities";
import { amt } from "./pdf";
import { ERIK, SOFIA } from "./portfolio";

/**
 * Engagement data (SPEC §7): invites in every status, message threads, proposals, communications, notifications for
 * both audiences, the simulated email outbox, GP exchanges (KYC packages + inbound GP events) and investor notes.
 */

const ERIK_ACTOR = userAt("investor", "Erik Lindqvist");
const SOFIA_ACTOR = userAt("investor2", "Sofia Andersen");
const MATCHER: Actor = { type: "agent", id: "opportunity-matcher", name: "Opportunity Matcher", onBehalfOf: "advisor" };
const INVITE_ASSISTANT: Actor = { type: "agent", id: "invite-assistant", name: "Invite Assistant", onBehalfOf: "advisor" };

function token(): string {
  let t = "";
  while (t.length < 24) t += Math.floor(rand() * 36).toString(36);
  return t;
}

const advisorOf = (inv: Investor): Actor => (inv.advisor === "advisor2" ? ADVISOR2 : ADVISOR);

export async function seedEngagement() {
  invites();
  threads();
  proposals();
  communications();
  gpExchanges();
  notifications();
  notes();
  const erik = db().investors.find((i) => i.id === ERIK);
  if (erik) erik.lastLoginAt = agoIso(1);
}

// ---------- outbox / notification helpers (seed-time timestamps) ----------

function email(investorId: string | undefined, to: string, toName: string, subject: string, body: string, kind: OutboxKind, at: string, sentBy: Actor, link?: string, refId?: string) {
  db().outbox.push({ id: sid("out"), to, toName, investorId, subject, body, at, kind, sentBy, link, refId });
}

function notify(n: Omit<PortalNotification, "id" | "readBy"> & { readBy?: string[] }) {
  db().notifications.push({ id: sid("ntf"), readBy: [], ...n });
}

// ---------- invites ----------

function invites() {
  const s = db();
  const mkInvestor = (name: string, country: string, daysAgo: number): Investor => {
    const first = name.split(" ")[0].toLowerCase();
    const last = name.split(" ").slice(-1)[0].toLowerCase();
    const inv: Investor = {
      id: sid("inv"),
      clientNumber: `NH-${1001 + s.investors.length}`,
      name,
      type: "person",
      email: `${first}.${last}@example.com`,
      country,
      language: "en",
      advisor: "advisor",
      status: "invited",
      segment: "Private Banking",
      riskProfile: "balanced",
      investmentObjectives: "To be discussed.",
      liquidityNeeds: "medium",
      investableAssets: 1_000_000,
      tags: ["prospect"],
      members: [],
      createdAt: agoIso(daysAgo),
      activity: [],
    };
    s.investors.push(inv);
    return inv;
  };
  const base = (inv: Investor, status: Invite["status"], daysAgo: number, by: string, extra: Partial<Invite> = {}): Invite => {
    const iv: Invite = {
      id: sid("ivt"),
      email: inv.email,
      name: inv.name,
      investorId: inv.id,
      token: token(),
      status,
      subject: "Your invitation to the Nordhavn Investor Portal",
      message: `Dear ${inv.name.split(" ")[0]},\n\nI am pleased to invite you to the Nordhavn Investor Portal, where you can complete your onboarding online, follow your private markets investments and reach me directly.\n\nKind regards,\n${by === "advisor2" ? "Jonas Berg" : "Mette Kjær"}\nNordhavn Private Bank`,
      expiresAt: ago(daysAgo - 30),
      invitedBy: by,
      createdAt: agoIso(daysAgo + 1),
      ...extra,
    };
    if (status !== "draft") iv.sentAt = agoIso(daysAgo);
    s.invites.push(iv);
    if (iv.sentAt) {
      email(inv.id, inv.email, inv.name, iv.subject!, iv.message, "invite", iv.sentAt, userAt(by, by === "advisor2" ? "Jonas Berg" : "Mette Kjær"), `/invite/${iv.token}`, iv.id);
      audit({ actor: userAt(by, by === "advisor2" ? "Jonas Berg" : "Mette Kjær") }, "invite.send", "invite", iv.id, inv.id, `Sent a portal invitation to ${inv.name} (${inv.email})`, undefined, { at: iv.sentAt, feed: false });
    }
    return iv;
  };

  // Accepted: Sofia and the onboarding investors who signed up via an invite.
  const sofia = s.investors.find((i) => i.id === SOFIA)!;
  base(sofia, "accepted", 40, "advisor2", { acceptedAt: agoIso(38), username: "investor2", remindersSent: 0 });
  audit({ actor: SOFIA_ACTOR }, "invite.accept", "invite", s.invites.at(-1)!.id, SOFIA, "Accepted the invitation and created a portal login", undefined, { at: agoIso(38) });
  for (const inv of s.investors.filter((i) => i.status === "onboarding" && i.id !== SOFIA).slice(0, 3)) {
    const d = Math.max(6, Math.round((Date.parse(SEED_TODAY) - Date.parse(inv.createdAt)) / 86_400_000));
    base(inv, "accepted", d, inv.advisor, { acceptedAt: agoIso(d - 1) });
  }

  // The invited prospects: one sent (personalised by the Invite Assistant), one sent with a reminder, one draft.
  const invited = s.investors.filter((i) => i.status === "invited");
  if (invited[0]) base(invited[0], "sent", 3, invited[0].advisor, { personalisedBy: INVITE_ASSISTANT.id, batchId: "batch_s0001" });
  if (invited[1]) {
    base(invited[1], "sent", 9, invited[1].advisor, { remindersSent: 1, batchId: "batch_s0001" });
    email(invited[1].id, invited[1].email, invited[1].name, "Reminder: your Nordhavn Investor Portal invitation", `Dear ${invited[1].name.split(" ")[0]},\n\nA friendly reminder that your invitation is waiting for you.`, "invite_reminder", agoIso(2), SEED_ACTOR, `/invite/${s.invites.at(-1)!.token}`, s.invites.at(-1)!.id);
  }
  if (invited[2]) base(invited[2], "draft", 0, invited[2].advisor, { personalisedBy: INVITE_ASSISTANT.id });

  // Expired and revoked invites (prospect profiles that never signed up).
  base(mkInvestor("Henrik Aalto", "SE", 70), "expired", 70, "advisor", { expiresAt: ago(40) });
  base(mkInvestor("Marie Fabre", "CH", 25), "revoked", 25, "advisor2");
}

// ---------- message threads ----------

function threads() {
  const s = db();
  const nwCall = s.transactions.find((t) => t.investorId === ERIK && t.opportunityId === OPP.northwind && t.status === "due");
  const push = (t: Omit<MessageThread, "id"> & { id?: string }) => {
    const th: MessageThread = { id: t.id ?? sid("thr"), ...t } as MessageThread;
    s.threads.push(th);
    return th;
  };

  push({
    id: "thr_lindqvist_nwcall",
    investorId: ERIK,
    accountId: "acc_lindqvist_ind",
    subject: "Northwind capital call — which account pays?",
    messages: [
      {
        id: sid("msg"),
        from: "investor",
        fromName: "Erik Lindqvist",
        fromRole: "investor",
        body: `Hi Mette,\n\nI received the Northwind II capital call notice${nwCall ? ` (${amt(nwCall.currency, nwCall.amount)}, due ${nwCall.dueDate})` : ""}. Could it be paid from the Lindqvist Holding AB account instead of my personal account? And what exactly is this call financing?\n\nBest regards,\nErik`,
        at: agoIso(2),
      },
    ],
    status: "waiting_on_advisor",
    unreadBy: ["advisors"],
    createdAt: agoIso(2),
    updatedAt: agoIso(2),
    assignedTo: "advisor",
  });
  push({
    investorId: ERIK,
    subject: "Your new proposal: income and infrastructure",
    messages: [
      { id: sid("msg"), from: "advisor", fromName: "Mette Kjær", fromRole: "admin", body: "Dear Erik,\n\nAs discussed at our review, I have prepared a proposal to add income-generating private markets exposure. You can find it under Opportunities → Proposals. Happy to walk you through it.\n\nKind regards,\nMette", at: agoIso(8) },
      { id: sid("msg"), from: "investor", fromName: "Erik Lindqvist", fromRole: "investor", body: "Thanks Mette — I had a look. Fjordline looks interesting; can we talk about Kestrel next week?", at: agoIso(7) },
      { id: sid("msg"), from: "advisor", fromName: "Mette Kjær", fromRole: "admin", body: "Of course. I have also prepared the Northwind II subscription for Lindqvist Holding AB as we agreed — it is waiting for your signature.", at: agoIso(3) },
    ],
    status: "waiting_on_investor",
    unreadBy: ["investor"],
    createdAt: agoIso(8),
    updatedAt: agoIso(3),
    assignedTo: "advisor",
  });
  push({
    investorId: ERIK,
    subject: "Annual review meeting",
    messages: [
      { id: sid("msg"), from: "advisor", fromName: "Mette Kjær", fromRole: "admin", body: "Dear Erik, shall we meet for the annual review on the 14th at 10:00?", at: agoIso(125) },
      { id: sid("msg"), from: "investor", fromName: "Erik Lindqvist", fromRole: "investor", body: "Works for me. Karin will join.", at: agoIso(124) },
    ],
    status: "closed",
    unreadBy: [],
    createdAt: agoIso(125),
    updatedAt: agoIso(124),
  });
  push({
    investorId: SOFIA,
    accountId: "acc_andersen_ind",
    subject: "Updated proof of address needed",
    messages: [
      {
        id: sid("msg"),
        from: "advisor2",
        fromName: "Jonas Berg",
        fromRole: "admin",
        body: "Hi Sofia,\n\nThe fund administrator needs a proof of address issued within the last three months, and your CPR number as tax identification number. You can upload the document directly in your onboarding — the assistant can read it for you.\n\nBest,\nJonas",
        at: agoIso(6),
      },
    ],
    status: "waiting_on_investor",
    unreadBy: ["investor2"],
    createdAt: agoIso(6),
    updatedAt: agoIso(6),
    assignedTo: "advisor2",
  });

  const active = s.investors.filter((i) => i.status === "active" && i.id !== ERIK);
  const subjects: [string, string, MessageThread["status"], number][] = [
    ["Redemption from Aurora", "Hello, I would like to understand how a partial redemption from Aurora works and when I would receive the money. Is there a gate?", "waiting_on_advisor", 1],
    ["Tax voucher for last year", "Could you send me the tax voucher for last year? I cannot find it in the documents section.", "open", 4],
    ["Change of address", "We have moved — please update our address to Strandvejen 40, Hellerup.", "closed", 30],
    ["Interest in Kestrel V", "I saw Kestrel Venture V is coming up. What is the minimum and when does it open?", "waiting_on_advisor", 0.5],
  ];
  subjects.forEach(([subject, body, status, d], i) => {
    const inv = active[(i * 4 + 1) % active.length];
    const adv = advisorOf(inv);
    const msgs: MessageThread["messages"] = [{ id: sid("msg"), from: inv.username ?? `client:${inv.id}`, fromName: inv.name, fromRole: "investor", body, at: agoIso(d) }];
    if (status === "closed" || status === "open") msgs.push({ id: sid("msg"), from: adv.id, fromName: adv.name, fromRole: "admin", body: status === "closed" ? "Thank you — updated." : "I will look into it and get back to you today.", at: agoIso(Math.max(0, d - 1)) });
    push({ investorId: inv.id, subject, messages: msgs, status, unreadBy: status === "waiting_on_advisor" ? ["advisors"] : [], createdAt: agoIso(d), updatedAt: msgs.at(-1)!.at, assignedTo: inv.advisor });
  });
  for (const t of s.threads) {
    for (const m of t.messages) {
      if (m.fromRole === "investor") audit({ actor: m.from.startsWith("client:") ? advisorOf(s.investors.find((i) => i.id === t.investorId)!) : userAt(m.from, m.fromName ?? m.from) }, "message.send", "thread", t.id, t.investorId, `Message: ${t.subject}`, undefined, { at: m.at, feed: false });
    }
  }
}

// ---------- proposals ----------

function proposals() {
  const s = db();
  const erik: Proposal = {
    id: "prp_lindqvist_income",
    investorId: ERIK,
    accountId: "acc_lindqvist_ind",
    title: "Adding income and venture exposure",
    items: [
      { opportunityId: OPP.fjord, amount: 100_000, currency: "EUR", shareClassId: "sc_fj_d", note: "Quarterly income; complements the closed-end funds' capital calls." },
      { opportunityId: OPP.kestrel, amount: 250_000, currency: "USD", shareClassId: "sc_ke_a", note: "From Lindqvist Holding AB once the fund opens; professional investors only." },
    ],
    rationale:
      "**Why now.** Your private markets allocation is about 21% of investable assets against a 25% target, and almost all of it is closed-end growth exposure with EUR 0.2m of capital calls expected over the next 12 months.\n\n**Fjordline Income (EUR 100,000)** adds quarterly income (current yield ~5.2%) and monthly liquidity, which also helps fund upcoming calls.\n\n**Kestrel Venture V (USD 250,000)** gives venture exposure the portfolio lacks today, sized at ~3% of investable assets. It suits Lindqvist Holding AB (professional investor).\n\n*Risks:* illiquidity of Kestrel (10+ years), USD currency exposure, venture dispersion.",
    status: "viewed",
    createdBy: MATCHER,
    createdAt: agoIso(9),
    sentAt: agoIso(8),
    viewedAt: agoIso(7),
    aiGenerated: true,
  };
  s.proposals.push(erik);
  audit({ actor: ADVISOR }, "proposal.send", "proposal", erik.id, ERIK, `Sent the proposal "${erik.title}"`, undefined, { at: erik.sentAt, href: `/opportunities?proposal=${erik.id}` });
  email(ERIK, "erik.lindqvist@example.se", "Erik Lindqvist", "Mette Kjær sent you an investment proposal", "Your advisor has prepared a proposal: Adding income and venture exposure. Open it in the portal.", "proposal", erik.sentAt!, ADVISOR, `/opportunities?proposal=${erik.id}`, erik.id);

  const active = s.investors.filter((i) => i.status === "active" && i.id !== ERIK);
  const mk = (inv: Investor, status: Proposal["status"], d: number, oppId: string, amount: number, ai: boolean) => {
    const o = s.opportunities.find((x) => x.id === oppId)!;
    const p: Proposal = {
      id: sid("prp"),
      investorId: inv.id,
      accountId: s.accounts.find((a) => a.investorId === inv.id && a.status === "approved")?.id,
      title: `${o.shortName} for your portfolio`,
      items: [{ opportunityId: o.id, amount, currency: o.currency, shareClassId: o.shareClasses[0].id }],
      rationale: `${o.tagline}. Fits a ${inv.riskProfile} risk profile with ${inv.liquidityNeeds} liquidity needs.`,
      status,
      createdBy: ai ? { ...MATCHER, onBehalfOf: inv.advisor } : advisorOf(inv),
      createdAt: agoIso(d + 1),
      aiGenerated: ai,
    };
    if (status !== "draft") p.sentAt = agoIso(d);
    if (status === "accepted" || status === "declined") {
      p.decidedAt = agoIso(Math.max(0, d - 3));
      p.investorComment = status === "declined" ? "Not this year — I prefer to keep more liquidity." : "Happy to proceed.";
    }
    s.proposals.push(p);
  };
  mk(active[2], "draft", 1, OPP.aurora, 75_000, true);
  mk(active[5], "accepted", 50, OPP.northwind, 200_000, false);
  mk(active[8], "declined", 35, OPP.copper, 300_000, false);
  mk(active[11], "sent", 4, OPP.boreal, 100_000, true);
}

// ---------- communications ----------

function communications() {
  const s = db();
  const active = s.investors.filter((i) => i.status === "active");
  const sentAt = agoIso(20);
  const q = quarterEnd(addDays(SEED_TODAY, -95));
  s.communications.push({
    id: sid("com"),
    subject: "Private markets update and upcoming capital calls",
    body: `Dear investor,\n\nThe quarterly reports for the period ending ${q} are being published in the portal over the coming weeks. Northwind Infrastructure II and Copperline Growth Equity III will issue capital calls in the next month; you will receive a notice in the portal and by email.\n\nKind regards,\nNordhavn Private Markets`,
    recipientInvestorIds: active.map((i) => i.id),
    recipientFilter: { status: "active" },
    channels: { platform: true, email: true },
    status: "sent",
    createdBy: ADVISOR,
    createdAt: agoIso(21),
    sentAt,
    sentBy: ADVISOR,
  });
  const comId = s.communications.at(-1)!.id;
  for (const inv of active) {
    email(inv.id, inv.email, inv.name, "Private markets update and upcoming capital calls", "See the message in your Nordhavn Investor Portal.", "communication", sentAt, ADVISOR, "/messages", comId);
    notify({ audience: "investor", investorId: inv.id, type: "COMMUNICATION", title: "Private markets update and upcoming capital calls", href: "/notifications", createdAt: sentAt, readBy: inv.username ? [inv.username] : [] });
  }
  audit({ actor: ADVISOR }, "communication.send", "communication", comId, undefined, `Sent "Private markets update and upcoming capital calls" to ${active.length} investors`, undefined, { at: sentAt });
  s.communications.push({
    id: sid("com"),
    subject: "Year-end: tax documents timeline",
    body: "Dear investor,\n\nTax vouchers for this year will be available in the portal by 15 February. Funds with K-1 equivalents may publish later.\n\n[Draft — check dates with Fund Operations before sending]",
    recipientInvestorIds: active.filter((i) => i.type === "person").map((i) => i.id),
    recipientFilter: { status: "active", type: "person" },
    channels: { platform: true, email: false },
    status: "draft",
    createdBy: { type: "agent", id: "investor-communications", name: "Investor Communications", onBehalfOf: "advisor2" },
    createdAt: agoIso(1),
    aiGenerated: true,
  });
  // Maker-checker between two people (SPEC §5): four-eyes is on for send_communication (DEFAULT_SETTINGS), so Jonas
  // Berg's send of this communication waits for a second advisor — Mette approves it under Approvals.
  const kestrelHolders = active.filter((i) => ["growth", "aggressive"].includes(i.riskProfile));
  s.communications.push({
    id: sid("com"),
    subject: "Kestrel Venture Partners V — first close next quarter",
    body: "Dear investor,\n\nKestrel Venture Partners V Access, a European and US seed and Series A fund focused on deep tech and climate, expects its first close next quarter. If you would like to receive the fund documents or discuss whether it fits your portfolio, reply to this message or book a call with your advisor.\n\nThis is information, not investment advice.\n\nKind regards,\nNordhavn Private Markets",
    recipientInvestorIds: kestrelHolders.map((i) => i.id),
    recipientFilter: { status: "active", riskProfile: ["growth", "aggressive"] },
    channels: { platform: true, email: true },
    status: "draft",
    createdBy: ADVISOR2,
    createdAt: agoIso(0.3),
  });
  const kestrelCom = s.communications.at(-1)!;
  s.approvals.push({
    id: sid("apr"),
    toolName: "send_communication",
    title: `Send "${kestrelCom.subject}" to ${kestrelCom.recipientInvestorIds.length} investors`,
    summary: `Active investors with risk profile growth or aggressive · platform + email\n\n${kestrelCom.body.slice(0, 400)}`,
    input: { communicationId: kestrelCom.id },
    requestedBy: ADVISOR2,
    requestedAt: agoIso(0.25),
    status: "pending",
  });
}

// ---------- GP exchanges ----------

function gpExchanges() {
  const s = db();
  for (const acc of s.accounts) {
    const ob = acc.onboarding;
    if (!ob.submittedAt) continue;
    const status = acc.status === "approved" || acc.status === "inactive" ? "accepted" : acc.status === "changes_requested" ? "changes_requested" : acc.status === "rejected" ? "rejected" : "acknowledged";
    const cr = ob.changeRequests.at(-1);
    s.gpExchanges.push({
      id: sid("gpx"),
      kind: "kyc_package",
      refId: acc.id,
      investorId: acc.investorId,
      payloadSummary: `KYC package ${acc.number} (${acc.accountType}${acc.entityType ? `/${acc.entityType}` : ""}, ${acc.documents.length} documents)`,
      status,
      sentAt: ob.submittedAt,
      respondedAt: ob.decidedAt ?? cr?.at ?? addDays(ob.submittedAt.slice(0, 10), 1) + "T09:00:00.000Z",
      response: status === "changes_requested" ? cr?.message : status === "accepted" ? "KYC approved." : status === "rejected" ? "Source of wealth could not be verified." : "Received — in review.",
      gpReference: ob.gpReference,
      direction: "outbound",
    });
  }
  // Inbound GP events: one per fund-level call / distribution in the last year.
  const seen = new Set<string>();
  for (const t of s.transactions) {
    if (!t.eventId || seen.has(t.eventId) || t.date < ago(365)) continue;
    if (t.type !== "capital_call" && t.type !== "distribution") continue;
    seen.add(t.eventId);
    const holders = s.transactions.filter((x) => x.eventId === t.eventId);
    const o = s.opportunities.find((x) => x.id === t.opportunityId)!;
    s.gpExchanges.push({
      id: sid("gpx"),
      kind: t.type === "capital_call" ? "capital_call" : "distribution",
      refId: o.id,
      opportunityId: o.id,
      payloadSummary: `${o.shortName}: ${t.description.split(" — ")[0]} for ${holders.length} Nordhavn holder(s), total ${amt(t.currency, holders.reduce((a, x) => a + x.amount, 0))}`,
      status: "accepted",
      sentAt: `${t.date}T07:00:00.000Z`,
      direction: "inbound",
      gpReference: t.eventId.toUpperCase(),
    });
  }
}

// ---------- notifications ----------

function notifications() {
  const s = db();
  // Admin bell
  for (const acc of s.accounts.filter((a) => a.status === "submitted")) {
    const inv = s.investors.find((i) => i.id === acc.investorId)!;
    notify({ audience: "admin", investorId: inv.id, type: "ONBOARDING_SUBMITTED", title: `${inv.name} submitted onboarding for ${acc.number}`, href: `/admin/accounts/${acc.id}`, createdAt: acc.onboarding.submittedAt! });
  }
  notify({ audience: "admin", investorId: ERIK, type: "MESSAGE_RECEIVED", title: "New message from Erik Lindqvist: Northwind capital call — which account pays?", href: "/admin/messages?thread=thr_lindqvist_nwcall", createdAt: agoIso(2) });
  notify({ audience: "admin", investorId: SOFIA, type: "INVITE_ACCEPTED", title: "Sofia Andersen accepted the invitation", href: `/admin/investors/${SOFIA}`, createdAt: agoIso(38), readBy: ["advisor", "advisor2"] });
  notify({ audience: "admin", investorId: ERIK, type: "PROPOSAL_DECIDED", title: "Erik Lindqvist viewed the proposal “Adding income and venture exposure”", href: `/admin/proposals/prp_lindqvist_income`, createdAt: agoIso(7), readBy: ["advisor"] });
  const overdue = s.transactions.find((t) => t.status === "overdue");
  if (overdue) {
    const inv = s.investors.find((i) => i.id === overdue.investorId)!;
    notify({ audience: "admin", investorId: inv.id, type: "CAPITAL_CALL", title: `Overdue capital call: ${inv.name} — ${amt(overdue.currency, overdue.amount)} (due ${overdue.dueDate})`, href: `/admin/capital-activity?status=overdue`, createdAt: agoIso(3) });
  }
  for (const sub of s.subscriptions.filter((x) => x.status === "signed" || x.status === "submitted_to_gp")) {
    const inv = s.investors.find((i) => i.id === sub.investorId)!;
    notify({ audience: "admin", investorId: inv.id, type: "SUBSCRIPTION_UPDATE", title: `${inv.name} ${sub.status === "signed" ? "signed" : "submitted"} a subscription to ${s.opportunities.find((o) => o.id === sub.opportunityId)?.shortName}`, href: `/admin/subscriptions/${sub.id}`, createdAt: sub.signedAt ?? sub.createdAt });
  }
  const expiring = s.accounts.filter((a) => a.kycExpiresAt && a.kycExpiresAt <= ago(-60)).length;
  if (expiring) notify({ audience: "admin", type: "GENERAL", title: `${expiring} account(s) have KYC expiring within 60 days`, href: "/admin/accounts?kyc=expiring", createdAt: agoIso(1) });

  // Investor bells: every holder of an upcoming call; quarterly reports; Erik and Sofia specifics.
  for (const t of s.transactions.filter((x) => x.status === "due")) {
    const o = s.opportunities.find((x) => x.id === t.opportunityId)!;
    const inv = s.investors.find((i) => i.id === t.investorId)!;
    notify({ audience: "investor", investorId: inv.id, type: "CAPITAL_CALL", title: `${o.shortName}: capital call of ${amt(t.currency, t.amount)} due ${t.dueDate}`, href: `/portfolio/${t.holdingId}`, createdAt: `${t.date}T08:00:00.000Z` });
    email(inv.id, inv.email, inv.name, `Capital call notice — ${o.shortName}`, `A capital call of ${amt(t.currency, t.amount)} is due on ${t.dueDate}. The notice is in your Nordhavn Investor Portal.`, "capital_call_notice", `${t.date}T08:00:00.000Z`, GP, `/portfolio/${t.holdingId}`, t.id);
  }
  const lastQ = quarterEnd(addDays(SEED_TODAY, -95));
  for (const d of s.documents.filter((x) => x.investorId === ERIK && x.category === "quarterly_report" && x.date === lastQ)) {
    notify({ audience: "investor", investorId: ERIK, type: "DOCUMENT_PUBLISHED", title: `New document: ${d.title}`, href: `/documents?doc=${d.id}`, createdAt: d.uploadedAt });
  }
  email(ERIK, "erik.lindqvist@example.se", "Erik Lindqvist", "New quarterly reports are available", "New quarterly reports have been published in your Nordhavn Investor Portal.", "report_available", agoIso(2), SEED_ACTOR, "/documents");
  notify({ audience: "investor", investorId: ERIK, type: "SUBSCRIPTION_UPDATE", title: "Mette Kjær prepared your Northwind II subscription — ready to sign", href: `/opportunities/${OPP.northwind}/invest?subscription=sub_lindqvist_nw`, createdAt: agoIso(3) });
  notify({ audience: "investor", investorId: ERIK, type: "PROPOSAL_RECEIVED", title: "New proposal: Adding income and venture exposure", href: "/opportunities?proposal=prp_lindqvist_income", createdAt: agoIso(8), readBy: ["investor"] });
  notify({ audience: "investor", investorId: ERIK, type: "MESSAGE_RECEIVED", title: "New message from Mette Kjær", href: "/messages", createdAt: agoIso(3) });
  notify({ audience: "investor", investorId: SOFIA, type: "ONBOARDING_CHANGES_REQUESTED", title: "Changes requested on your onboarding (NH-1002-01)", body: "A recent proof of address and your tax identification number are needed.", href: "/accounts/acc_andersen_ind/onboarding/individual-account-holder-details", createdAt: agoIso(6) });
  notify({ audience: "investor", investorId: SOFIA, type: "MESSAGE_RECEIVED", title: "New message from Jonas Berg", href: "/messages", createdAt: agoIso(6) });
  const sofiaAcc = s.accounts.find((a) => a.id === "acc_andersen_ind");
  if (sofiaAcc?.onboarding.changeRequests[0]) {
    email(SOFIA, "sofia.andersen@example.dk", "Sofia Andersen", "Action needed: your onboarding", sofiaAcc.onboarding.changeRequests[0].message, "kyc_changes_requested", agoIso(6), GP, "/accounts/acc_andersen_ind/onboarding/individual-account-holder-details", sofiaAcc.id);
  }
  // Onboarding reminders to stalled onboardings
  for (const acc of s.accounts.filter((a) => a.status === "onboarding" && a.onboarding.updatedAt && a.onboarding.updatedAt < agoIso(14))) {
    const inv = s.investors.find((i) => i.id === acc.investorId)!;
    email(inv.id, inv.email, inv.name, "Reminder: complete your onboarding", `Your onboarding for ${acc.number} is ${Math.round((acc.onboarding.completedStepIds.length / Math.max(1, acc.onboarding.sequence.length)) * 100)}% complete.`, "onboarding_reminder", agoIso(7), SEED_ACTOR, `/accounts/${acc.id}/onboarding/${acc.onboarding.sequence[acc.onboarding.completedStepIds.length] ?? acc.onboarding.sequence[0]}`, acc.id);
  }
  void int;
}

// ---------- notes ----------

function notes() {
  const s = db();
  const push = (n: Omit<InvestorNote, "id">) => s.notes.push({ id: sid("note"), ...n });
  push({
    investorId: ERIK,
    kind: "review",
    title: "Annual review",
    content:
      "## Annual review — Erik Lindqvist\n\n- Private markets ~21% of investable assets (target 25%).\n- Happy with Helix VIII and Meridian distributions; wants more **income** and is curious about **venture**.\n- Karin to become co-holder on a joint account (onboarding to start).\n- Liquidity: no large needs; summer house renovation next year (~EUR 150k).\n\n**Actions:** prepare proposal (income + venture), open joint account, Northwind II top-up via Lindqvist Holding AB.",
    createdBy: ADVISOR,
    createdAt: agoIso(120),
    pinned: true,
  });
  push({ investorId: ERIK, kind: "call_log", title: "Call: Northwind top-up", content: "Erik agreed to a EUR 250k Northwind II commitment from Lindqvist Holding AB. I will prepare the subscription for his signature.", createdBy: ADVISOR, createdAt: agoIso(4) });
  push({ investorId: SOFIA, kind: "note", title: "First private markets investment", content: "New client referred by her brother. First private markets investment; interested in Aurora (income). Explain liquidity terms carefully.", createdBy: ADVISOR2, createdAt: agoIso(39) });
  const active = s.investors.filter((i) => i.status === "active" && i.id !== ERIK);
  for (const inv of active.slice(0, 6)) {
    push({ investorId: inv.id, kind: "note", title: "Relationship note", content: `${inv.name}: ${inv.investmentObjectives} Risk profile ${inv.riskProfile}.`, createdBy: advisorOf(inv), createdAt: agoIso(int(20, 300)) });
  }
}
