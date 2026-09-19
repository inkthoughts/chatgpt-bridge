import OpenAI from "openai";
import type { AIProvider } from "./ai-provider.js";

export class OpenAIProvider implements AIProvider {
  private readonly openai: OpenAI;

  constructor(apiKey: string) {
    this.openai = new OpenAI({
      apiKey,
    });
  }

  async ask(prompt: string): Promise<string> {
    const response = await this.openai.responses.create({
      model: "gpt-5.6-luna",
      input: prompt,
    });

    return response.output_text;
  }
}