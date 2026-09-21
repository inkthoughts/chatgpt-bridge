import { GoogleGenAI } from "@google/genai";
import type { ImageProvider } from "./image-provider.js";

export class GoogleImageProvider implements ImageProvider {
  private readonly gemini: GoogleGenAI;

  constructor(apiKey: string) {
    this.gemini = new GoogleGenAI({
      apiKey,
    });
  }

  async generate(prompt: string): Promise<string> {
    const response = await this.gemini.models.generateContent({
      model: "gemini-3.1-flash-image",
      contents: prompt,
      config: {
        responseModalities: ["TEXT", "IMAGE"],
        imageConfig: {
          aspectRatio: "16:9",
          imageSize: "1K",
        },
      },
    });

    const parts = response.candidates?.[0]?.content?.parts ?? [];

    for (const part of parts) {
      if (part.inlineData?.data) {
        return part.inlineData.data;
      }
    }

    throw new Error("Nano Banana 2 returned no image.");
  }
}
