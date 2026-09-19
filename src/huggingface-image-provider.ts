import { InferenceClient } from "@huggingface/inference";
import type { ImageProvider } from "./image-provider.js";

export class HuggingFaceImageProvider implements ImageProvider {
  private readonly hf: InferenceClient;

  constructor(token: string) {
    this.hf = new InferenceClient(token);
  }

  async generate(prompt: string): Promise<string> {
    const image = await this.hf.textToImage(
      {
        model: "black-forest-labs/FLUX.1-schnell",
        inputs: prompt,
      },
      {
        outputType: "blob",
      }
    );

    return Buffer.from(await image.arrayBuffer()).toString("base64");
  }
}