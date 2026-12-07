// Area D — inline AI widgets other areas embed (SPEC §8.3). Import from "@/components/ai".
export { openCopilot } from "./copilot-bus";
export { AskAiButton, ExplainButton, AskAboutFundButton, SuitabilityButton, type ExplainKind } from "./AskAiButton";
export { AiSummaryCard, type AiSummaryKind } from "./AiSummaryCard";
export { AgentRunButton, PrepareReviewButton, SuggestOpportunitiesButton, DraftReminderButton, RunKycPrecheckButton, DraftReplyButton, PersonaliseInviteButton } from "./AgentRunButton";
export { ConfirmationCard, ConfirmationsList } from "./ConfirmationCard";
export { McpAccessCard } from "./McpAccessCard";
export { useRunStatus, type RunStatusView } from "./useRunStatus";
