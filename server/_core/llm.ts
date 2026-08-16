import { ENV } from "./env";
import { logger } from "./logger";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: "audio/mpeg" | "audio/wav" | "application/pdf" | "audio/mp4" | "video/mp4" ;
  };
};

export type MessageContent = string | TextContent | ImageContent | FileContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice =
  | ToolChoicePrimitive
  | ToolChoiceByName
  | ToolChoiceExplicit;

export type InvokeParams = {
  messages: Message[];
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  maxCompletionTokens?: number;
  max_completion_tokens?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  model?: string;
  thinking?: Record<string, unknown>;
  reasoning?: Record<string, unknown>;
  temperature?: number;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: Role;
      content: string | Array<TextContent | ImageContent | FileContent>;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

const ensureArray = (
  value: MessageContent | MessageContent[]
): MessageContent[] => (Array.isArray(value) ? value : [value]);

const normalizeContentPart = (
  part: MessageContent
): TextContent | ImageContent | FileContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map(part => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility
  if (contentParts.length === 1 && contentParts[0].type === "text") {
    return {
      role,
      name,
      content: contentParts[0].text,
    };
  }

  return {
    role,
    name,
    content: contentParts,
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error(
        "tool_choice 'required' was provided but no tools were configured"
      );
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly"
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_LLM_MAX_RETRIES = 2;

// There is no built-in fallback provider: the base URL must come from
// configuration so requests never silently target a hardcoded host.
const resolveApiUrl = () => {
  const configured = ENV.forgeApiUrl?.trim();
  if (!configured) {
    throw new Error(
      "The AI provider base URL is not configured. Set AI_BASE_URL to the AI provider endpoint, for example https://api.example.com/v1."
    );
  }

  const trimmed = configured.replace(/\/+$/, "");
  // Operators may configure the full completions endpoint directly; use it as-is.
  if (trimmed.endsWith("/chat/completions")) {
    return trimmed;
  }
  return `${trimmed}/v1/chat/completions`;
};

const assertApiKey = () => {
  if (!ENV.forgeApiKey) {
    throw new Error(
      "AI_API_KEY is not configured. Set AI_API_KEY, or BUILT_IN_FORGE_API_KEY as the legacy fallback."
    );
  }
};

const resolveRequestTimeoutMs = () =>
  Number.isFinite(ENV.llmRequestTimeoutMs) && ENV.llmRequestTimeoutMs > 0
    ? ENV.llmRequestTimeoutMs
    : DEFAULT_LLM_REQUEST_TIMEOUT_MS;

const resolveMaxRetries = () =>
  Number.isFinite(ENV.llmMaxRetries) && ENV.llmMaxRetries >= 0
    ? Math.floor(ENV.llmMaxRetries)
    : DEFAULT_LLM_MAX_RETRIES;

const normalizeResponseFormat = ({
  responseFormat,
  response_format,
  outputSchema,
  output_schema,
}: {
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
}):
  | { type: "json_schema"; json_schema: JsonSchema }
  | { type: "text" }
  | { type: "json_object" }
  | undefined => {
  const explicitFormat = responseFormat || response_format;
  if (explicitFormat) {
    if (
      explicitFormat.type === "json_schema" &&
      !explicitFormat.json_schema?.schema
    ) {
      throw new Error(
        "responseFormat json_schema requires a defined schema object"
      );
    }
    return explicitFormat;
  }

  const schema = outputSchema || output_schema;
  if (!schema) return undefined;

  if (!schema.name || !schema.schema) {
    throw new Error("outputSchema requires both name and schema");
  }

  return {
    type: "json_schema",
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
    },
  };
};

const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 30_000;

type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

const sleep = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
};

// Only transient failures are worth retrying: network errors, request
// timeouts, and server-side/rate-limit statuses. Client errors such as
// 400/401/403/404 will fail identically on every attempt, so they are
// returned to the caller immediately.
const isRetryableStatus = (status: number) =>
  status === 408 || status === 429 || status >= 500;

// AbortSignal.timeout raises a DOMException named TimeoutError (AbortError in
// some runtimes) when the deadline passes.
const isTimeoutAbort = (error: unknown) =>
  error instanceof DOMException &&
  (error.name === "TimeoutError" || error.name === "AbortError");

// Equal-jitter exponential backoff. The cap/2 floor guarantees a minimum
// delay so a misbehaving caller loop slows down instead of hammering the
// upstream while it keeps returning errors.
const computeBackoffDelay = (
  attempt: number,
  retryAfterMs?: number
): number => {
  const cap = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
  const jittered = cap / 2 + Math.random() * (cap / 2);
  return Math.min(Math.max(jittered, retryAfterMs ?? 0), RETRY_MAX_DELAY_MS);
};

// Retries transient failures (network errors, 408, 429, 5xx) with exponential
// backoff bounded by ENV.llmMaxRetries, honoring Retry-After when present,
// then returns the final Response so callers keep their existing error
// handling. Each attempt gets its own timeout via AbortSignal.timeout.
const fetchWithBackoff = async (
  url: string,
  init: FetchInit
): Promise<Response> => {
  const maxRetries = resolveMaxRetries();
  const timeoutMs = resolveRequestTimeoutMs();
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const isLastAttempt = attempt === maxRetries;

    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok || !isRetryableStatus(response.status) || isLastAttempt) {
        return response;
      }

      const retryAfterMs = parseRetryAfter(
        response.headers.get("retry-after")
      );
      try {
        await response.body?.cancel();
      } catch {
        // Body already settled; nothing to clean up.
      }
      logger.warn("LLM request retrying after transient status", {
        attempt: attempt + 1,
        maxRetries,
        status: response.status,
      });
      await sleep(computeBackoffDelay(attempt, retryAfterMs));
    } catch (error) {
      if (isTimeoutAbort(error)) {
        logger.warn("LLM request timed out", {
          attempt: attempt + 1,
          maxRetries,
          timeoutMs,
        });
        throw new Error("The AI request timed out. Please try again.");
      }

      lastError = error;
      if (isLastAttempt) {
        logger.error("LLM request failed with a network error", {
          message: error instanceof Error ? error.message : String(error),
        });
        throw new Error("The AI request failed. Please try again in a moment.");
      }
      logger.warn("LLM request retrying after network error", {
        attempt: attempt + 1,
        maxRetries,
      });
      await sleep(computeBackoffDelay(attempt));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("The AI request failed after exhausting all retries.");
};

// Successful completions end with "stop" (or "tool_calls" when tools are in
// play). Anything else — "length", "content_filter", ... — means the output
// is truncated or unusable and must not be consumed silently.
const assertFinishedCompletion = (result: InvokeResult) => {
  const finishReason = result.choices?.[0]?.finish_reason ?? null;
  if (!finishReason || finishReason === "stop" || finishReason === "tool_calls") {
    return;
  }

  logger.error("LLM response ended before completion", {
    finishReason,
    model: result.model,
  });

  if (finishReason === "length") {
    throw new Error(
      "The AI response was cut off before it was complete because it reached the output limit. Please try a simpler request."
    );
  }
  if (finishReason === "content_filter") {
    throw new Error(
      "The AI provider filtered the response content, so the request could not be completed. Please rephrase your request."
    );
  }
  throw new Error(
    `The AI response ended before it was complete (finish reason "${finishReason}"). Please try again.`
  );
};

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  assertApiKey();

  const {
    messages,
    tools,
    toolChoice,
    tool_choice,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
    model,
    thinking,
    reasoning,
    maxTokens,
    max_tokens,
    maxCompletionTokens,
    max_completion_tokens,
    temperature,
  } = params;

  const payload: Record<string, unknown> = {
    messages: messages.map(normalizeMessage),
  };

  if (model) {
    payload.model = model;
  }

  if (tools && tools.length > 0) {
    payload.tools = tools;
  }

  const normalizedToolChoice = normalizeToolChoice(
    toolChoice || tool_choice,
    tools
  );
  if (normalizedToolChoice) {
    payload.tool_choice = normalizedToolChoice;
  }

  const resolvedMaxTokens = max_tokens ?? maxTokens;
  const resolvedMaxCompletionTokens = max_completion_tokens ?? maxCompletionTokens;
  if (typeof resolvedMaxCompletionTokens === "number") {
    payload.max_completion_tokens = resolvedMaxCompletionTokens;
  } else if (typeof resolvedMaxTokens === "number") {
    // GPT-5 models reserve output budget differently when reasoning is available.
    // Using max_completion_tokens keeps a structured visible response from being
    // consumed by hidden reasoning tokens; other provider families keep max_tokens.
    if (model?.startsWith("gpt-5")) {
      payload.max_completion_tokens = resolvedMaxTokens;
    } else {
      payload.max_tokens = resolvedMaxTokens;
    }
  }

  if (thinking) {
    payload.thinking = thinking;
  }
  if (reasoning) {
    payload.reasoning = reasoning;
  }
  // Sampling is opt-in: reasoning-model families (GPT-5+) reject temperature,
  // so it is only sent when a caller asks for it explicitly.
  if (typeof temperature === "number") {
    payload.temperature = temperature;
  }

  const normalizedResponseFormat = normalizeResponseFormat({
    responseFormat,
    response_format,
    outputSchema,
    output_schema,
  });

  if (normalizedResponseFormat) {
    payload.response_format = normalizedResponseFormat;
  }

  const apiUrl = resolveApiUrl();
  const startedAt = Date.now();
  const response = await fetchWithBackoff(apiUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ENV.forgeApiKey}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    // Raw provider error text can contain keys, account detail, or stack
    // traces: keep it in the server log only and give callers a fixed,
    // sanitized message.
    const errorText = await response.text().catch(() => "");
    logger.error("LLM request failed", {
      status: response.status,
      statusText: response.statusText,
      detail: errorText.slice(0, 4000),
    });
    throw new Error("The AI request failed. Please try again in a moment.");
  }

  let result: InvokeResult;
  try {
    result = (await response.json()) as InvokeResult;
  } catch (error) {
    logger.error("LLM response was not valid JSON", {
      message: error instanceof Error ? error.message : String(error),
    });
    throw new Error("The AI provider returned an unreadable response. Please try again.");
  }

  assertFinishedCompletion(result);
  // Observability for cost and latency: metadata only, never message content.
  logger.info("LLM request completed", {
    model: result.model,
    durationMs: Date.now() - startedAt,
    finishReason: result.choices?.[0]?.finish_reason ?? null,
    promptTokens: result.usage?.prompt_tokens,
    completionTokens: result.usage?.completion_tokens,
    totalTokens: result.usage?.total_tokens,
  });
  return result;
}
