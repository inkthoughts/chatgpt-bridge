import "dotenv/config";

import { createServer as createHttpServer } from "node:http";
import { randomUUID } from "node:crypto";

import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";

import * as z from "zod/v4";

import OpenAI from "openai";

import { GoogleGenAI } from "@google/genai";
import { OpenAIImageProvider } from "./openai-image-provider.js";
import { HuggingFaceImageProvider } from "./huggingface-image-provider.js";
import { tavily } from "@tavily/core";
const generatedImages = new Map<string, { data: string; createdAt: number }>();
const IMAGE_TTL_MS = 60 * 60 * 1000;

function cleanupGeneratedImages() {
  const cutoff =
    Date.now() - IMAGE_TTL_MS;

  for (
    const [id, image]
    of generatedImages
  ) {
    if (
      image.createdAt < cutoff
    ) {
      generatedImages.delete(id);
    }
  }
}
const YOUTUBE_ANALYTICS_URL =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/analytics";

const YOUTUBE_VIDEO_ANALYTICS_URL =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/video-analytics";

const YOUTUBE_RECENT_VIDEOS_URL =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/recent-videos";

type RecentYouTubeVideo = {
  videoId?: string;
  title?: string;
  publishedAt?: string;
  privacyStatus?: string;
  views?: number;
  likes?: number;
  comments?: number;
  duration?: string;
  channelTitle?: string;
  thumbnail?: string;
};

type AnalyzedVideo = {
  title: string;
  publishedAt: string | null;
  privacyStatus: string;
  views: number;
  likes: number;
  comments: number;
  duration: string;
  durationSeconds: number | null;
  ageDays: number;
  topic: string;
  titlePattern: string;
};

function createMcpServer() {
  const server = new McpServer({
    name: "kodhak-core",
    version: "1.0.0",
  });

  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  const gemini = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
  });

  const imageProvider =
  process.env.HF_TOKEN
    ? new HuggingFaceImageProvider(
        process.env.HF_TOKEN
      )
    : new OpenAIImageProvider(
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

  // Ask Gemini
  server.registerTool(
    "ask_gemini",
    {
      description:
        "Send a prompt to a Google Gemini model and return its response.",
      inputSchema: {
        prompt: z.string().min(1).describe("The prompt to send"),
      },
    },
    async ({ prompt }) => {
      try {
        if (!process.env.GEMINI_API_KEY) {
          throw new Error(
            "GEMINI_API_KEY is not configured."
          );
        }

        const response = await gemini.models.generateContent({
          model: "gemini-3.6-flash",
          contents: prompt,
        });

        const text =
          response.text ??
          "Gemini returned an empty response.";

        return {
          content: [
            {
              type: "text",
              text,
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
        "Generate an image from a text prompt using the configured image provider.",
      inputSchema: {
        prompt: z.string().min(1).describe("The image prompt to generate"),
      },
    },
    async ({ prompt }) => {
      try {
        const imageData = await imageProvider.generate(prompt);
        const imageId = randomUUID();

generatedImages.set(imageId, {
  data: imageData,
  createdAt: Date.now(),
});

const imageUrl =
  `https://divine-recipe-bc26.dikeebuka18.workers.dev/generated/${imageId}.png`;
        return {
          content: [
            {
  type: "text",
  text: `Image generated successfully.\n\nImage URL: ${imageUrl}`,
},
{
  type: "resource_link",
  uri: imageUrl,
  name: `generated-${imageId}.png`,
  mimeType: "image/png",
  description: "Generated PNG image",
},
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

  // YouTube Content Analysis
  server.registerTool(
    "youtube_content_analysis",
    {
      description:
        "Analyze the connected YouTube channel's recent uploads for content patterns. Retrieves recent videos and evaluates observed performance by topic, title framing, video length, upload timing, and video age. Separates private videos and very recent uploads from established public videos, avoids treating small samples as proven causation, and returns observations, possible patterns, uncertainties, and suggested experiments for future videos.",

      inputSchema: {
        limit: z
          .number()
          .int()
          .min(3)
          .max(50)
          .optional()
          .describe(
            "Number of recent uploads to analyze. Defaults to 10."
          ),
      },
    },

    async ({ limit }) => {
      try {
        const params =
          new URLSearchParams();

        params.set(
          "limit",
          String(limit ?? 10)
        );

        const response =
          await fetch(
            `${YOUTUBE_RECENT_VIDEOS_URL}?${params.toString()}`
          );

        const data =
          await response.text();

        if (!response.ok) {
          throw new Error(
            `YouTube content analysis request failed (${response.status}): ${data}`
          );
        }

        const parsed: {
          channelTitle?: string;
          count?: number;
          videos?: RecentYouTubeVideo[];
        } = JSON.parse(data);

        const videos =
          Array.isArray(parsed.videos)
            ? parsed.videos
            : [];

        if (videos.length === 0) {
          throw new Error(
            "No YouTube videos were returned for analysis."
          );
        }

        const now =
          Date.now();

        const parseDurationSeconds = (
          duration: string
        ): number | null => {
          const match =
            duration.match(
              /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/
            );

          if (!match) {
            return null;
          }

          const hours =
            Number(match[1] ?? 0);

          const minutes =
            Number(match[2] ?? 0);

          const seconds =
            Number(match[3] ?? 0);

          return (
            hours * 3600 +
            minutes * 60 +
            seconds
          );
        };

        const formatDuration = (
          seconds: number | null
        ): string => {
          if (seconds === null) {
            return "unknown";
          }

          const minutes =
            Math.floor(
              seconds / 60
            );

          const remaining =
            seconds % 60;

          return `${minutes}:${String(
            remaining
          ).padStart(2, "0")}`;
        };

        const normalizeTitle = (
          title: string
        ): string =>
          title
            .toLowerCase()
            .replace(
              /[^a-z0-9\s]/g,
              " "
            )
            .replace(
              /\s+/g,
              " "
            )
            .trim();

        const getTitlePattern = (
          title: string
        ): string => {
          const normalized =
            normalizeTitle(title);

          if (
            normalized.startsWith(
              "what did"
            )
          ) {
            return "What Did curiosity";
          }

          if (
            normalized.startsWith(
              "how did"
            )
          ) {
            return "How Did question";
          }

          if (
            normalized.startsWith(
              "why does"
            ) ||
            normalized.startsWith(
              "why are"
            ) ||
            normalized.startsWith(
              "why is"
            ) ||
            normalized.startsWith(
              "why"
            )
          ) {
            return "Why question";
          }

          if (
            normalized.includes(
              "explained"
            )
          ) {
            return "Explained";
          }

          return "Other";
        };

        const getTopic = (
          title: string
        ): string => {
          const normalized =
            normalizeTitle(title);

          if (
            normalized.includes(
              "roblox"
            )
          ) {
            return "Gaming / Roblox";
          }

          if (
            normalized.includes(
              "roman"
            ) ||
            normalized.includes(
              "rome"
            )
          ) {
            return "Ancient Rome";
          }

          if (
            normalized.includes(
              "ice age"
            )
          ) {
            return "Ice Age / Human survival";
          }

          if (
            normalized.includes(
              "time zone"
            ) ||
            normalized.includes(
              "time zones"
            )
          ) {
            return "Geography / Time";
          }

          if (
            normalized.includes(
              "ocean"
            ) ||
            normalized.includes(
              "oceans"
            ) ||
            normalized.includes(
              "ships"
            )
          ) {
            return "Human exploration";
          }

          if (
            normalized.includes(
              "smoking"
            )
          ) {
            return "Human history / Smoking";
          }

          if (
            normalized.includes(
              "water"
            )
          ) {
            return "Human survival / Water";
          }

          if (
            normalized.includes(
              "early humans"
            ) ||
            normalized.includes(
              "ancient humans"
            ) ||
            normalized.includes(
              "human species"
            )
          ) {
            return "Early humans";
          }

          return "Other";
        };

        const analyzedVideos: AnalyzedVideo[] =
          videos.map(
            (
              video: RecentYouTubeVideo
            ): AnalyzedVideo => {
              const publishedAt =
                video.publishedAt
                  ? new Date(
                      video.publishedAt
                    )
                  : null;

              const ageDays =
                publishedAt &&
                !Number.isNaN(
                  publishedAt.getTime()
                )
                  ? Math.max(
                      0,
                      (
                        now -
                        publishedAt.getTime()
                      ) /
                        86400000
                    )
                  : 0;

              const durationSeconds =
                parseDurationSeconds(
                  video.duration ??
                    ""
                );

              const title =
                video.title ??
                "Untitled";

              return {
                title,
                publishedAt:
                  video.publishedAt ??
                  null,
                privacyStatus:
                  video.privacyStatus ??
                  "unknown",
                views:
                  Number(
                    video.views ??
                      0
                  ),
                likes:
                  Number(
                    video.likes ??
                      0
                  ),
                comments:
                  Number(
                    video.comments ??
                      0
                  ),
                duration:
                  formatDuration(
                    durationSeconds
                  ),
                durationSeconds,
                ageDays:
                  Number(
                    ageDays.toFixed(
                      2
                    )
                  ),
                topic:
                  getTopic(
                    title
                  ),
                titlePattern:
                  getTitlePattern(
                    title
                  ),
              };
            }
          );

        const publicVideos =
          analyzedVideos.filter(
            (
              video: AnalyzedVideo
            ): boolean =>
              video.privacyStatus ===
              "public"
          );

        const establishedVideos =
          publicVideos.filter(
            (
              video: AnalyzedVideo
            ): boolean =>
              video.ageDays >= 2
          );

        const recentVideos =
          publicVideos.filter(
            (
              video: AnalyzedVideo
            ): boolean =>
              video.ageDays < 2
          );

        const average = (
          values: number[]
        ): number =>
          values.length
            ? values.reduce(
                (
                  sum: number,
                  value: number
                ): number =>
                  sum + value,
                0
              ) /
              values.length
            : 0;

        const median = (
          values: number[]
        ): number => {
          if (
            !values.length
          ) {
            return 0;
          }

          const sorted =
            [
              ...values,
            ].sort(
              (
                a: number,
                b: number
              ) =>
                a - b
            );

          const middle =
            Math.floor(
              sorted.length /
                2
            );

          return sorted.length %
            2
            ? sorted[middle]
            : (
                sorted[
                  middle - 1
                ] +
                sorted[middle]
              ) / 2;
        };

        const topicGroups =
          new Map<
            string,
            AnalyzedVideo[]
          >();

        for (
          const video of publicVideos
        ) {
          if (
            !topicGroups.has(
              video.topic
            )
          ) {
            topicGroups.set(
              video.topic,
              []
            );
          }

          topicGroups
            .get(
              video.topic
            )!
            .push(video);
        }

        const topicAnalysis =
          Array.from(
            topicGroups.entries()
          )
            .map(
              (
                [
                  topic,
                  group,
                ]: [
                  string,
                  AnalyzedVideo[]
                ]
              ) => ({
                topic,
                videoCount:
                  group.length,
                totalViews:
                  group.reduce(
                    (
                      sum: number,
                      video: AnalyzedVideo
                    ): number =>
                      sum +
                      video.views,
                    0
                  ),
                averageViews:
                  Math.round(
                    average(
                      group.map(
                        (
                          video: AnalyzedVideo
                        ): number =>
                          video.views
                      )
                    )
                  ),
                medianViews:
                  Math.round(
                    median(
                      group.map(
                        (
                          video: AnalyzedVideo
                        ): number =>
                          video.views
                      )
                    )
                  ),
                videos:
                  group.map(
                    (
                      video: AnalyzedVideo
                    ) => ({
                      title:
                        video.title,
                      views:
                        video.views,
                      ageDays:
                        video.ageDays,
                    })
                  ),
              })
            )
            .sort(
              (
                a,
                b
              ) =>
                b.medianViews -
                a.medianViews
            );

        const titleGroups =
          new Map<
            string,
            AnalyzedVideo[]
          >();

        for (
          const video of publicVideos
        ) {
          if (
            !titleGroups.has(
              video.titlePattern
            )
          ) {
            titleGroups.set(
              video.titlePattern,
              []
            );
          }

          titleGroups
            .get(
              video.titlePattern
            )!
            .push(video);
        }

        const titleAnalysis =
          Array.from(
            titleGroups.entries()
          )
            .map(
              (
                [
                  pattern,
                  group,
                ]: [
                  string,
                  AnalyzedVideo[]
                ]
              ) => ({
                pattern,
                videoCount:
                  group.length,
                averageViews:
                  Math.round(
                    average(
                      group.map(
                        (
                          video: AnalyzedVideo
                        ): number =>
                          video.views
                      )
                    )
                  ),
                medianViews:
                  Math.round(
                    median(
                      group.map(
                        (
                          video: AnalyzedVideo
                        ): number =>
                          video.views
                      )
                    )
                  ),
                videos:
                  group.map(
                    (
                      video: AnalyzedVideo
                    ) => ({
                      title:
                        video.title,
                      views:
                        video.views,
                    })
                  ),
              })
            )
            .sort(
              (
                a,
                b
              ) =>
                b.medianViews -
                a.medianViews
            );

        const durationGroups = [
          {
            label:
              "Under 3 minutes",
            min: 0,
            max: 180,
          },
          {
            label:
              "3–5 minutes",
            min: 180,
            max: 300,
          },
          {
            label:
              "5–7 minutes",
            min: 300,
            max: 420,
          },
          {
            label:
              "7+ minutes",
            min: 420,
            max: Infinity,
          },
        ];

        const durationAnalysis =
          durationGroups.map(
            (
              bucket
            ) => {
              const group =
                publicVideos.filter(
                  (
                    video: AnalyzedVideo
                  ): boolean =>
                    video.durationSeconds !==
                      null &&
                    video.durationSeconds >=
                      bucket.min &&
                    video.durationSeconds <
                      bucket.max
                );

              return {
                range:
                  bucket.label,
                videoCount:
                  group.length,
                averageViews:
                  Math.round(
                    average(
                      group.map(
                        (
                          video: AnalyzedVideo
                        ): number =>
                          video.views
                      )
                    )
                  ),
                medianViews:
                  Math.round(
                    median(
                      group.map(
                        (
                          video: AnalyzedVideo
                        ): number =>
                          video.views
                      )
                    )
                  ),
                videos:
                  group.map(
                    (
                      video: AnalyzedVideo
                    ) => ({
                      title:
                        video.title,
                      views:
                        video.views,
                      duration:
                        video.duration,
                    })
                  ),
              };
            }
          );

        const sortedByViews =
          [
            ...establishedVideos,
          ].sort(
            (
              a: AnalyzedVideo,
              b: AnalyzedVideo
            ): number =>
              b.views - a.views
          );

        const topPerformers =
          sortedByViews
            .slice(0, 5)
            .map(
              (
                video: AnalyzedVideo
              ) => ({
                title:
                  video.title,
                views:
                  video.views,
                ageDays:
                  video.ageDays,
                topic:
                  video.topic,
                titlePattern:
                  video.titlePattern,
                duration:
                  video.duration,
              })
            );

        const lowestPerformers =
          [
            ...establishedVideos,
          ]
            .sort(
              (
                a: AnalyzedVideo,
                b: AnalyzedVideo
              ): number =>
                a.views - b.views
            )
            .slice(0, 5)
            .map(
              (
                video: AnalyzedVideo
              ) => ({
                title:
                  video.title,
                views:
                  video.views,
                ageDays:
                  video.ageDays,
                topic:
                  video.topic,
                titlePattern:
                  video.titlePattern,
                duration:
                  video.duration,
              })
            );

        const lengthCorrelationData =
          establishedVideos.filter(
            (
              video: AnalyzedVideo
            ): boolean =>
              video.durationSeconds !==
                null
          );

        let durationCorrelation:
          number | null = null;

        if (
          lengthCorrelationData.length >=
          3
        ) {
          const xs =
            lengthCorrelationData.map(
              (
                video: AnalyzedVideo
              ): number =>
                video.durationSeconds!
            );

          const ys =
            lengthCorrelationData.map(
              (
                video: AnalyzedVideo
              ): number =>
                video.views
            );

          const meanX =
            average(xs);

          const meanY =
            average(ys);

          const numerator =
            xs.reduce(
              (
                sum: number,
                x: number,
                index: number
              ): number =>
                sum +
                (x - meanX) *
                  (ys[index] -
                    meanY),
              0
            );

          const denominatorX =
            Math.sqrt(
              xs.reduce(
                (
                  sum: number,
                  x: number
                ): number =>
                  sum +
                  Math.pow(
                    x - meanX,
                    2
                  ),
                0
              )
            );

          const denominatorY =
            Math.sqrt(
              ys.reduce(
                (
                  sum: number,
                  y: number
                ): number =>
                  sum +
                  Math.pow(
                    y - meanY,
                    2
                  ),
                0
              )
            );

          if (
            denominatorX > 0 &&
            denominatorY > 0
          ) {
            durationCorrelation =
              Number(
                (
                  numerator /
                  (denominatorX *
                    denominatorY)
                ).toFixed(
                  3
                )
              );
          }
        }

        const output = {
          channelTitle:
            parsed.channelTitle ??
            "Unknown",

          analyzedCount:
            analyzedVideos.length,

          publicCount:
            publicVideos.length,

          establishedPublicCount:
            establishedVideos.length,

          tooRecentToJudge:
            recentVideos.length,

          privateCount:
            analyzedVideos.length -
            publicVideos.length,

          methodology: {
            establishedVideoRule:
              "Public videos at least 2 days old are used for stronger performance comparisons.",

            recentVideoRule:
              "Public videos less than 2 days old are reported separately because they have had less time to accumulate views.",

            privateVideoRule:
              "Private videos are excluded from performance comparisons.",

            interpretationRule:
              "Patterns are treated as observations or hypotheses, not proof of causation, especially with small samples.",
          },

          topPerformers,

          lowestPerformers,

          topicAnalysis,

          titleAnalysis,

          durationAnalysis,

          overallMetrics: {
            establishedAverageViews:
              Math.round(
                average(
                  establishedVideos.map(
                    (
                      video: AnalyzedVideo
                    ): number =>
                      video.views
                  )
                )
              ),

            establishedMedianViews:
              Math.round(
                median(
                  establishedVideos.map(
                    (
                      video: AnalyzedVideo
                    ): number =>
                      video.views
                  )
                )
              ),

            averageVideoLengthSeconds:
              Math.round(
                average(
                  lengthCorrelationData.map(
                    (
                      video: AnalyzedVideo
                    ): number =>
                      video.durationSeconds!
                  )
                )
              ),

            durationViewsCorrelation:
              durationCorrelation,
          },

          recentUploadsToWatch:
            recentVideos.map(
              (
                video: AnalyzedVideo
              ) => ({
                title:
                  video.title,
                views:
                  video.views,
                ageDays:
                  video.ageDays,
                duration:
                  video.duration,
                topic:
                  video.topic,
              })
            ),

          observedPatterns: [
            "Compare topics using median views when possible because a single unusually strong or weak video can distort averages.",

            "Compare title patterns only when enough videos exist in each pattern; small groups should be treated as exploratory evidence.",

            "Video length can be associated with views, but correlation alone does not establish that length caused the difference.",

            "New uploads should not be judged against older uploads until they have had comparable time to accumulate views.",
          ],

          suggestedExperiments: [
            {
              experiment:
                "Test curiosity-driven question titles against survival/problem titles.",

              reason:
                "Your current catalog contains multiple title structures, allowing future uploads to test whether framing consistently changes performance.",
            },

            {
              experiment:
                "Test several videos in the 2–5 minute range against several videos in the 5–8 minute range.",

              reason:
                "A single short or long video cannot establish a reliable length effect.",
            },

            {
              experiment:
                "Keep publishing one primary topic at a time while tracking performance over comparable ages.",

              reason:
                "This makes it easier to distinguish topic effects from recency effects.",
            },
          ],

          allAnalyzedVideos:
            analyzedVideos,
        };

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                output,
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

  // YouTube Topic Ideas
  server.registerTool(
    "youtube_topic_ideas",
    {
      description:
        "Generate fresh YouTube topic ideas for the connected channel using its recent upload history plus current web research. Avoids simply repeating existing uploads, identifies content gaps and adjacent opportunities, considers observed channel patterns, and returns research-backed topic concepts with suggested titles, angles, lengths, evidence signals, and caveats. This tool generates ideas rather than predicting guaranteed performance.",

      inputSchema: {
        count: z
          .number()
          .int()
          .min(3)
          .max(15)
          .optional()
          .describe(
            "Number of topic ideas to generate. Defaults to 8."
          ),

        direction: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Optional creative direction such as human history, ancient technology, survival, exploration, archaeology, or early humans."
          ),
      },
    },

    async ({
      count,
      direction,
    }) => {
      try {
        const requestedCount =
          count ?? 8;

        const recentParams =
          new URLSearchParams();

        recentParams.set(
          "limit",
          "25"
        );

        const recentResponse =
          await fetch(
            `${YOUTUBE_RECENT_VIDEOS_URL}?${recentParams.toString()}`
          );

        const recentData =
          await recentResponse.text();

        if (!recentResponse.ok) {
          throw new Error(
            `Recent YouTube videos request failed (${recentResponse.status}): ${recentData}`
          );
        }

        const recentParsed: {
          channelTitle?: string;
          count?: number;
          videos?: RecentYouTubeVideo[];
        } = JSON.parse(
          recentData
        );

        const recentVideos =
          Array.isArray(
            recentParsed.videos
          )
            ? recentParsed.videos
            : [];

        if (
          recentVideos.length ===
          0
        ) {
          throw new Error(
            "No recent YouTube videos were returned."
          );
        }

        const existingTitles =
          recentVideos
            .map(
              (
                video: RecentYouTubeVideo
              ): string =>
                video.title ??
                "Untitled"
            );

        const apiKey =
          process.env.TAVILY_API_KEY;

        if (!apiKey) {
          throw new Error(
            "TAVILY_API_KEY is not configured."
          );
        }

        const client =
          tavily({
            apiKey,
          });

        const researchQuery =
          direction
            ? `${direction} YouTube educational history explainer topics recent trends`
            : "educational history anthropology archaeology survival exploration YouTube topics recent trends";

        const research =
          await client.search(
            researchQuery,
            {
              searchDepth:
                "advanced",
              maxResults: 10,
            }
          );

        const channelSummary =
          recentVideos
            .map(
              (
                video: RecentYouTubeVideo
              ) =>
                `- ${video.title ?? "Untitled"} | ${video.views ?? 0} views | ${video.duration ?? "unknown duration"} | ${video.privacyStatus ?? "unknown"}`
            )
            .join(
              "\n"
            );

        const researchSummary =
          JSON.stringify(
            research,
            null,
            2
          );

        const directionInstruction =
          direction
            ? `The creator's requested direction is: ${direction}. Stay within this direction unless an adjacent idea is especially relevant.`
            : "Favor the creator's established educational/history/explainer direction while allowing adjacent topics that make strategic sense.";

        const prompt = `
You are the topic intelligence engine for a small educational YouTube channel called Relax thoughts.

Generate ${requestedCount} fresh video topic ideas.

${directionInstruction}

IMPORTANT:
- Do NOT simply repeat existing uploads.
- Do NOT assume that high views prove a topic caused the result.
- Do NOT claim an idea will go viral.
- Use the creator's own upload history as one signal, not as proof.
- Use current web research as another signal.
- Favor genuinely different angles rather than rewriting an existing title.
- Avoid near-duplicates of existing topics.
- Prioritize educational curiosity, historical events, archaeology, anthropology, ancient technology, survival, exploration, human behavior in historical contexts, and other subjects compatible with the channel.
- Consider topics that can work well as visual explainers.
- Prefer topics with a strong central question or mystery.
- Flag uncertainty where evidence is weak.
- Do not invent statistics, search volume, or audience data.

CURRENT CHANNEL:
${channelSummary}

EXISTING TITLES TO AVOID DUPLICATING:
${existingTitles.join("\n")}

CURRENT WEB RESEARCH:
${researchSummary}

Return the ideas in a clean numbered format.

For every idea provide:

1. Topic
2. Suggested title
3. Core angle
4. Why it fits the channel
5. What makes it different from existing uploads
6. Suggested video length
7. Research signal
8. Competition/content note
9. Confidence caveat

End with:
- 3 recurring content opportunities you see
- 3 topic areas to test cautiously
- 3 existing topics that should NOT simply be repeated without a new angle

Keep the reasoning factual and distinguish observations from hypotheses.
`;

        const response =
          await openai.responses.create(
            {
              model:
                "gpt-5.6-luna",
              input: prompt,
            }
          );

        const result =
          response.output_text;

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  channel:
                    recentParsed.channelTitle ??
                    "Relax thoughts",

                  requestedCount,

                  direction:
                    direction ??
                    null,

                  existingUploadCount:
                    recentVideos.length,

                  existingTitles,

                  researchQuery,

                  ideas:
                    result,

                  methodology: {
                    channelHistory:
                      "Recent uploads are used to identify existing themes and avoid simple repetition.",

                    webResearch:
                      "Current web research is used as an external signal for topic discovery and context.",

                    performanceWarning:
                      "Observed channel performance and external research are signals, not guarantees of future performance.",

                    predictionWarning:
                      "The tool does not claim that any topic will go viral or guarantee a particular result.",
                  },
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

const mcpHandler =
  createMcpHandler(
    () => createMcpServer(),
    {
      legacy: "stateless",
      responseMode: "json",
    }
  );

async function handleRequest(
  req: import("node:http").IncomingMessage
) {
  const protocol =
    "http";

  const host =
    req.headers.host ??
    "127.0.0.1:3000";

  const url =
    `${protocol}://${host}${req.url ?? "/"}`;

  const headers =
    new Headers();

  for (
    const [key, value] of Object.entries(
      req.headers
    )
  ) {
    if (
      Array.isArray(value)
    ) {
      headers.set(
        key,
        value.join(", ")
      );
    } else if (
      value !== undefined
    ) {
      headers.set(
        key,
        value
      );
    }
  }

  let body:
    | Buffer
    | undefined;

  if (
    req.method !== "GET" &&
    req.method !== "HEAD"
  ) {
    const chunks:
      Buffer[] = [];

    for await (
      const chunk of req
    ) {
      chunks.push(
        Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk)
      );
    }

    body =
      Buffer.concat(
        chunks
      );
  }

  return mcpHandler.fetch(
    new Request(
      url,
      {
        method:
          req.method ??
          "GET",
        headers,
        body:
          body &&
          body.length > 0
            ? body
            : undefined,
        duplex: "half",
      } as RequestInit & {
        duplex: "half";
      }
    )
  );
}

const httpServer =
  createHttpServer(
    async (
      req,
      res
    ) => {
      if (
  req.url?.startsWith("/generated/")
) {
  cleanupGeneratedImages();

  const match =
    req.url.match(
      /^\/generated\/([a-f0-9-]+)\.png$/
    );

  if (!match) {
    res.statusCode = 404;
    res.end("Image not found");
    return;
  }

  const image =
    generatedImages.get(match[1]);

  if (!image) {
    res.statusCode = 404;
    res.end("Image not found");
    return;
  }

  const buffer =
    Buffer.from(
      image.data,
      "base64"
    );

  res.statusCode = 200;

  res.setHeader(
    "Content-Type",
    "image/png"
  );

  res.setHeader(
    "Content-Length",
    buffer.length
  );

  res.setHeader(
    "Cache-Control",
    "public, max-age=3600"
  );

  res.end(buffer);
  return;
}
      const auth =
        req.headers.authorization;

      const expected =
        `Bearer ${process.env.MCP_AUTH_TOKEN}`;

      if (
        auth !== expected
      ) {
        res.statusCode =
          401;

        res.setHeader(
          "Content-Type",
          "application/json"
        );

        res.end(
          JSON.stringify({
            error:
              "Unauthorized",
          })
        );

        return;
      }

      try {
        if (
          req.method ===
          "OPTIONS"
        ) {
          res.statusCode =
            204;

          res.end();

          return;
        }

        const response =
          await handleRequest(
            req
          );

        res.statusCode =
          response.status;

        response.headers.forEach(
          (
            value,
            key
          ) => {
            res.setHeader(
              key,
              value
            );
          }
        );

        const buffer =
          Buffer.from(
            await response.arrayBuffer()
          );

        res.end(
          buffer
        );
      } catch (
        error
      ) {
        console.error(
          "HTTP server error:",
          error
        );

        if (
          !res.headersSent
        ) {
          res.statusCode =
            500;

          res.setHeader(
            "Content-Type",
            "application/json"
          );
        }

        res.end(
          JSON.stringify({
            error:
              error instanceof Error
                ? error.message
                : String(error),
          })
        );
      }
    }
  );

httpServer.listen(
  Number(
    process.env.PORT
  ) || 3000,
  "0.0.0.0",
  () => {
    console.error(
      "Kodhak Core MCP server running"
    );

    console.error(
      "Local MCP endpoint: http://127.0.0.1:3000/mcp"
    );
  }
);