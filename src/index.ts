import { createServer as createHttpServer } from "node:http";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import OpenAI from "openai";
import { OpenAIImageProvider } from "./openai-image-provider.js";
import { tavily } from "@tavily/core";

const YOUTUBE_ANALYTICS_URL =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/analytics";

const YOUTUBE_VIDEO_ANALYTICS_URL =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/video-analytics";

const YOUTUBE_RECENT_VIDEOS_URL =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/recent-videos";

function createMcpServer() {
  const server = new McpServer({
    name: "kodhak-core",
    version: "1.0.0",
  });

  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  const imageProvider = new OpenAIImageProvider(
    process.env.OPENAI_API_KEY ?? ""
  );

  // Ask ChatGPT
  server.registerTool(
    "ask_chatgpt",
    {
      description:
        "Send a prompt to an OpenAI GPT model and return its response.",
      inputSchema: {
        prompt: z.string().min(1).describe("The prompt to send"),
      },
    },
    async ({ prompt }) => {
      try {
        const response = await openai.responses.create({
          model: "gpt-5.6-luna",
          input: prompt,
        });

        return {
          content: [
            {
              type: "text",
              text: response.output_text,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // Generate Image
  server.registerTool(
    "generate_image",
    {
      description:
        "Generate an image from a text prompt using OpenAI's image model.",
      inputSchema: {
        prompt: z.string().min(1).describe("The image prompt to generate"),
      },
    },
    async ({ prompt }) => {
      try {
        const imageData = await imageProvider.generate(prompt);

        return {
          content: [
            {
              type: "image",
              data: imageData,
              mimeType: "image/png",
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // General Web Research
  server.registerTool(
    "research_web",
    {
      description:
        "Search the web for current information and return relevant sources and summaries.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("The topic or question to research"),
      },
    },
    async ({ query }) => {
      try {
        const apiKey = process.env.TAVILY_API_KEY;

        if (!apiKey) {
          throw new Error("TAVILY_API_KEY is not configured.");
        }

        const client = tavily({
          apiKey,
        });

        const response = await client.search(query, {
          searchDepth: "advanced",
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(response, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // YouTube Research
  server.registerTool(
    "youtube_research",
    {
      description:
        "Research a YouTube topic using current web information. Find relevant sources, competing content, factual angles, and useful ideas for creating an educational video.",
      inputSchema: {
        topic: z
          .string()
          .min(1)
          .describe("The YouTube topic to research"),
      },
    },
    async ({ topic }) => {
      try {
        const apiKey = process.env.TAVILY_API_KEY;

        if (!apiKey) {
          throw new Error("TAVILY_API_KEY is not configured.");
        }

        const client = tavily({
          apiKey,
        });

        const response = await client.search(topic, {
          searchDepth: "advanced",
          maxResults: 10,
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  topic,
                  research: response,
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // YouTube Analytics
  server.registerTool(
    "youtube_analytics",
    {
      description:
        "Retrieve the connected YouTube channel's recent private analytics, including daily views, watch time, average view duration, average view percentage, subscribers gained, and subscribers lost.",
      inputSchema: {
        input: z
          .string()
          .optional()
          .describe("Optional request context for the analytics query"),
      },
    },
    async ({ input }) => {
      try {
        const response = await fetch(YOUTUBE_ANALYTICS_URL);

        const data = await response.text();

        if (!response.ok) {
          throw new Error(
            `YouTube Analytics request failed (${response.status}): ${data}`
          );
        }

        return {
          content: [
            {
              type: "text" as const,
              text: data,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // YouTube Video Analytics
  server.registerTool(
    "youtube_video_analytics",
    {
      description:
        "Retrieve YouTube analytics for individual videos over a requested date range. Use days for a relative range such as 7 or 30 days, or use startDate and endDate for an exact YYYY-MM-DD range. Examples: last 7 days, last 30 days, or September 1 to September 19. YouTube Analytics data may lag by roughly 48–72 hours.",

      inputSchema: {
        days: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe(
            "Number of days to analyze, such as 7 or 30."
          ),

        startDate: z
          .string()
          .optional()
          .describe(
            "Exact analytics start date in YYYY-MM-DD format."
          ),

        endDate: z
          .string()
          .optional()
          .describe(
            "Exact analytics end date in YYYY-MM-DD format."
          ),
      },
    },

    async ({
      days,
      startDate,
      endDate,
    }) => {
      try {
        const params =
          new URLSearchParams();

        if (days !== undefined) {
          params.set(
            "days",
            String(days)
          );
        }

        if (startDate) {
          params.set(
            "startDate",
            startDate
          );
        }

        if (endDate) {
          params.set(
            "endDate",
            endDate
          );
        }

        const queryString =
          params.toString();

        const url =
          queryString
            ? `${YOUTUBE_VIDEO_ANALYTICS_URL}?${queryString}`
            : YOUTUBE_VIDEO_ANALYTICS_URL;

        const response =
          await fetch(url);

        const data =
          await response.text();

        if (!response.ok) {
          throw new Error(
            `YouTube video analytics request failed (${response.status}): ${data}`
          );
        }

        return {
          content: [
            {
              type: "text" as const,
              text: data,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error
                  ? error.message
                  : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // YouTube Recent Videos
  server.registerTool(
    "youtube_recent_videos",
    {
      description:
        "Retrieve the connected YouTube channel's most recently published videos. Returns recent uploads including videos with zero analytics activity. Use this tool when the user asks to see recent videos, latest uploads, newest videos, or wants to analyze their current uploads rather than historical top performers.",

      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe(
            "Number of recent videos to return. Defaults to 10."
          ),
      },
    },

    async ({ limit }) => {
      try {
        const params =
          new URLSearchParams();

        if (limit !== undefined) {
          params.set(
            "limit",
            String(limit)
          );
        }

        const queryString =
          params.toString();

        const url =
          queryString
            ? `${YOUTUBE_RECENT_VIDEOS_URL}?${queryString}`
            : YOUTUBE_RECENT_VIDEOS_URL;

        const response =
          await fetch(url);

        const data =
          await response.text();

        if (!response.ok) {
          throw new Error(
            `YouTube recent videos request failed (${response.status}): ${data}`
          );
        }

        return {
          content: [
            {
              type: "text" as const,
              text: data,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error
                  ? error.message
                  : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  return server;
}

const mcpHandler = createMcpHandler(
  () => createMcpServer(),
  {
    legacy: "stateless",
    responseMode: "json",
  }
);

async function handleRequest(req: import("node:http").IncomingMessage) {
  const protocol = "http";
  const host = req.headers.host ?? "127.0.0.1:3000";
  const url = `${protocol}://${host}${req.url ?? "/"}`;

  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }

  let body: Buffer | undefined;

  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks: Buffer[] = [];

    for await (const chunk of req) {
      chunks.push(
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      );
    }

    body = Buffer.concat(chunks);
  }

  return mcpHandler.fetch(
    new Request(url, {
      method: req.method ?? "GET",
      headers,
      body: body && body.length > 0 ? body : undefined,
      duplex: "half",
    } as RequestInit & { duplex: "half" })
  );
}

const httpServer = createHttpServer(async (req, res) => {
  const auth = req.headers.authorization;
  const expected = `Bearer ${process.env.MCP_AUTH_TOKEN}`;

  if (auth !== expected) {
    res.statusCode = 401;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Unauthorized" }));
    return;
  }

  try {
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    const response = await handleRequest(req);

    res.statusCode = response.status;

    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });

    const buffer = Buffer.from(
      await response.arrayBuffer()
    );

    res.end(buffer);
  } catch (error) {
    console.error("HTTP server error:", error);

    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
    }

    res.end(
      JSON.stringify({
        error:
          error instanceof Error ? error.message : String(error),
      })
    );
  }
});

httpServer.listen(
  Number(process.env.PORT) || 3000,
  "0.0.0.0",
  () => {
    console.error("Kodhak Core MCP server running");
    console.error(
      "Local MCP endpoint: http://127.0.0.1:3000/mcp"
    );
  }
);