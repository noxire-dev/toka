import Anthropic from "@anthropic-ai/sdk";
import type { AIProvider, Message, ToolSchema } from "../types.js";

export class ClaudeProvider implements AIProvider {
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model = "claude-sonnet-4-6") {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async chat(messages: Message[], tools: ToolSchema[]): Promise<Message> {
    const anthropicMessages = messages
      .filter((m) => m.role !== "system")
      .map((m) => this.toAnthropicMessage(m));

    const systemMsg = messages.find((m) => m.role === "system");

    const anthropicTools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: {
        type: "object" as const,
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
    }));

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 8192,
      system: systemMsg?.content ?? "",
      messages: anthropicMessages,
      tools: anthropicTools.length > 0 ? anthropicTools : undefined,
    });

    return this.fromAnthropicResponse(response);
  }

  private toAnthropicMessage(msg: Message): Anthropic.MessageParam {
    if (msg.role === "tool") {
      return {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: msg.toolCallId!,
            content: msg.content,
          },
        ],
      };
    }

    if (msg.role === "assistant" && msg.toolCalls?.length) {
      const content: Anthropic.ContentBlockParam[] = [];
      if (msg.content) content.push({ type: "text", text: msg.content });
      for (const tc of msg.toolCalls) {
        content.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      return { role: "assistant", content };
    }

    return { role: msg.role as "user" | "assistant", content: msg.content };
  }

  private fromAnthropicResponse(response: Anthropic.Message): Message {
    const textBlocks = response.content.filter((b) => b.type === "text");
    const toolBlocks = response.content.filter((b) => b.type === "tool_use");

    const content = textBlocks.map((b) => (b as Anthropic.TextBlock).text).join("\n");

    const toolCalls = toolBlocks.map((b) => {
      const tu = b as Anthropic.ToolUseBlock;
      return {
        id: tu.id,
        name: tu.name,
        arguments: tu.input as Record<string, unknown>,
      };
    });

    return {
      role: "assistant",
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    };
  }
}
