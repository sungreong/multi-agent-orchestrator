import { streamPost } from "./client";

type Listener = Parameters<typeof streamPost>[2];
type Options = Parameters<typeof streamPost>[3];
type Run = {
  input_message: string;
  execution_mode: string;
  selected_agent_version_ids?: string[];
  selected_agent_ids?: string[];
};
type ChatRun = Run & {
  session_id: string;
  agent_assignments?: { version_id: string; task: string }[];
  timeout_seconds?: number;
  run_max_output_tokens?: number;
  max_output_usd?: number;
  output_usd_per_million?: number;
};

export function runChatSession(request: ChatRun, listen: Listener, options?: Options) {
  return streamPost("/api/chat/runs/stream", request, listen, options);
}

export function runStudioTest(request: Run & { session_id?: never }, listen: Listener, options?: Options) {
  const { input_message, execution_mode, selected_agent_version_ids, selected_agent_ids } = request;
  return streamPost("/api/studio/runs/stream", {
    input_message, execution_mode, selected_agent_version_ids, selected_agent_ids,
  }, listen, options);
}
