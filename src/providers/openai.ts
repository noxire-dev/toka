import OpenAI from "openai";
import type { AIProvider, Message, ToolSchema } from "../types.js";

export class OpenAIProvider implements AIProvider {
  private client: OpenAI;
  private model: string;

  constructor(apiKey: string, model = "gpt-4o", baseUrl?: string) {
    this.client = new OpenAI({ apiKey, baseURL: baseUrl });
    this.model = model;
  }

  async chat(messages: Message[], tools: ToolSchema[]): Promise<Message> {
    const openaiMessages = messages.map((m) => this.toOpenAIMessage(m));

    const openaiTools: OpenAI.ChatCompletionTool[] = tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: {
          type: "object",
          properties: Object.fromEntries(
            Object.entries(t.parameters).map(([key, p]) => [
              key,
              { type: p.type, description: p.description },
            ]),
          ),
          required: Object.entries(t.parameters)
            .filter(([, p]) => p.required !== false)
            .map(([key]) => key),
        },
      },
    }));

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: openaiMessages,
      tools: openaiTools.length > 0 ? openaiTools : undefined,
    });

    const choice = response.choices[0]!;
    const msg = choice.message;

    const toolCalls = msg.tool_calls?.map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: JSON.parse(tc.function.arguments),
    }));

    return {
      role: "assistant",
      content: msg.content ?? "",
      toolCalls: toolCalls?.length ? toolCalls : undefined,
    };
  }

  private toOpenAIMessage(msg: Message): OpenAI.ChatCompletionMessageParam {
    if (msg.role === "tool") {
      return {
        role: "tool",
        tool_call_id: msg.toolCallId!,
        content: msg.content,
      };
    }

    if (msg.role === "assistant" && msg.toolCalls?.length) {
      return {
        role: "assistant",
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      };
    }

    return {
      role: msg.role as "system" | "user" | "assistant",
      content: msg.content,
    };
  }
}
