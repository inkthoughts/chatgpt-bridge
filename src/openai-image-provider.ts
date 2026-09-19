import OpenAI from "openai";
import type { ImageProvider } from "./image-provider.js";

export class OpenAIImageProvider implements ImageProvider {
  private readonly openai: OpenAI;

  constructor(apiKey: string) {
    this.openai = new OpenAI({
      apiKey,
    });
  }

  async generate(prompt: string): Promise<string> {
    const result = await this.openai.images.generate({
      model: "gpt-image-1",
      prompt,
    });

    const image = result.data?.[0];

    if (!image?.b64_json) {
      throw new Error("Image generation returned no image data.");
    }

    return image.b64_json;
  }
}
