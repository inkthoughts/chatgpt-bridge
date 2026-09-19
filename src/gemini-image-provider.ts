import { GoogleGenAI } from "@google/genai";
import type { ImageProvider } from "./image-provider.js";

export class GeminiImageProvider implements ImageProvider {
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
      },
    });

    const parts = response.candidates?.[0]?.content?.parts ?? [];

    for (const part of parts) {
      const inlineData = part.inlineData;

      if (inlineData?.data) {
        return inlineData.data;
      }
    }

    throw new Error("Gemini image generation returned no image data.");
  }
}