import {
  AuthorizationError,
  OAuthProvider,
  type AuthRequest,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";

interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  MCP_AUTH_TOKEN: string;
  YOUTUBE_CLIENT_ID: string;
  YOUTUBE_CLIENT_SECRET: string;
}

const RENDER_MCP_URL =
  "https://chatgpt-bridge-buu2.onrender.com/mcp";

const YOUTUBE_REDIRECT_URI =
  "https://divine-recipe-bc26.dikeebuka18.workers.dev/youtube/callback";

/**
 * Handles authenticated MCP requests.
 */
const imageHandler = {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const url = new URL(request.url);

    if (!url.pathname.startsWith("/generated/")) {
      return new Response("Not Found", {
        status: 404,
      });
    }

    const renderUrl =
      `https://chatgpt-bridge-buu2.onrender.com${url.pathname}`;

    const proxyRequest = new Request(renderUrl, request);
proxyRequest.headers.set(
  "Authorization",
  `Bearer ${env.MCP_AUTH_TOKEN}`
);

return fetch(proxyRequest);
  },
};
const apiHandler = {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const proxyRequest = new Request(
      RENDER_MCP_URL,
      request
    );

    proxyRequest.headers.set(
      "Authorization",
      `Bearer ${env.MCP_AUTH_TOKEN}`
    );

  const response = await fetch(proxyRequest);
console.log("RENDER RESPONSE STATUS:", response.status);

if (request.method === "POST") {
  try {
    const mcpMethod = request.headers.get("mcp-method");

    if (mcpMethod === "server/discover") {
      const requestBody = await request.clone().text();

      console.log(
        "CLAUDE DISCOVER REQUEST BODY:",
        requestBody
      );

      const body = await response.clone().text();

      console.log(
        "SERVER/DISCOVER HAS youtube_subscribers:",
        body.includes('"youtube_subscribers"')
      );

      console.log(
        "SERVER/DISCOVER HAS youtube_video_analytics:",
        body.includes('"youtube_video_analytics"')
      );
    }
  } catch {}
}
return response;
  },
};

/**
 * Handles OAuth authorization and YouTube authentication.
 */
const defaultHandler = {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const url = new URL(request.url);

    /**
     * Start YouTube OAuth.
     */
    if (url.pathname === "/youtube/login") {
      const state = crypto.randomUUID();

      const googleUrl = new URL(
        "https://accounts.google.com/o/oauth2/v2/auth"
      );

      googleUrl.searchParams.set(
        "client_id",
        env.YOUTUBE_CLIENT_ID
      );

      googleUrl.searchParams.set(
        "redirect_uri",
        YOUTUBE_REDIRECT_URI
      );

      googleUrl.searchParams.set(
        "response_type",
        "code"
      );

      googleUrl.searchParams.set(
        "scope",
        "https://www.googleapis.com/auth/yt-analytics.readonly https://www.googleapis.com/auth/youtube.readonly"
      );

      googleUrl.searchParams.set(
        "access_type",
        "offline"
      );

      googleUrl.searchParams.set(
        "prompt",
        "consent"
      );

      googleUrl.searchParams.set(
        "state",
        state
      );

      return Response.redirect(
        googleUrl.toString(),
        302
      );
    }

    /**
     * YouTube OAuth callback.
     *
     * Exchanges Google's authorization code
     * for access and refresh tokens.
     */
    if (url.pathname === "/youtube/callback") {
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");

      if (error) {
        return new Response(
          `YouTube authorization failed: ${error}`,
          { status: 400 }
        );
      }

      if (!code) {
        return new Response(
          "Missing authorization code.",
          { status: 400 }
        );
      }

      const tokenResponse = await fetch(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",
          },

          body: new URLSearchParams({
            code,
            client_id: env.YOUTUBE_CLIENT_ID,
            client_secret:
              env.YOUTUBE_CLIENT_SECRET,
            redirect_uri:
              YOUTUBE_REDIRECT_URI,
            grant_type:
              "authorization_code",
          }),
        }
      );

      const tokenData =
        (await tokenResponse.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
          token_type?: string;
          error?: string;
          error_description?: string;
        };

      if (!tokenResponse.ok) {
        return new Response(
          `Token exchange failed: ${
            tokenData.error_description ??
            tokenData.error ??
            "Unknown error"
          }`,
          { status: 400 }
        );
      }

      if (!tokenData.refresh_token) {
        return new Response(
          "Token exchange succeeded, but Google did not return a refresh token.",
          { status: 400 }
        );
      }

      /**
       * Store the refresh token securely in Cloudflare KV.
       */
      await env.OAUTH_KV.put(
        "youtube:refresh_token:owner",
        tokenData.refresh_token
      );

      return new Response(
        "YouTube connected successfully. Refresh token securely stored.",
        { status: 200 }
      );
    }

    /**
     * YouTube Analytics test endpoint.
     *
     * Uses the stored refresh token to obtain
     * a fresh Google access token, then requests
     * channel analytics.
     */
    if (url.pathname === "/youtube/analytics") {
      const refreshToken =
        await env.OAUTH_KV.get(
          "youtube:refresh_token:owner"
        );

      if (!refreshToken) {
        return new Response(
          "YouTube is not connected.",
          { status: 401 }
        );
      }

      /**
       * Get a fresh Google access token.
       */
      const tokenResponse = await fetch(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",
          },

          body: new URLSearchParams({
            client_id:
              env.YOUTUBE_CLIENT_ID,

            client_secret:
              env.YOUTUBE_CLIENT_SECRET,

            refresh_token:
              refreshToken,

            grant_type:
              "refresh_token",
          }),
        }
      );

      const tokenData =
        (await tokenResponse.json()) as {
          access_token?: string;
          expires_in?: number;
          token_type?: string;
          error?: string;
          error_description?: string;
        };

      if (
        !tokenResponse.ok ||
        !tokenData.access_token
      ) {
        return new Response(
          `Google token refresh failed: ${
            tokenData.error_description ??
            tokenData.error ??
            "Unknown error"
          }`,
          { status: 400 }
        );
      }

      /**
       * Use a recent seven-day window.
       *
       * YouTube Analytics data can have
       * processing latency, so we end the
       * range three days in the past.
       */
      const endDate = new Date();

      endDate.setUTCDate(
        endDate.getUTCDate() - 3
      );

      const startDate = new Date(
        endDate
      );

      startDate.setUTCDate(
        startDate.getUTCDate() - 6
      );

      const formatDate = (date: Date) =>
        date.toISOString().slice(0, 10);

      const analyticsUrl = new URL(
        "https://youtubeanalytics.googleapis.com/v2/reports"
      );

      analyticsUrl.searchParams.set(
        "ids",
        "channel==MINE"
      );

      analyticsUrl.searchParams.set(
        "startDate",
        formatDate(startDate)
      );

      analyticsUrl.searchParams.set(
        "endDate",
        formatDate(endDate)
      );

      analyticsUrl.searchParams.set(
        "metrics",
        "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost"
      );

      analyticsUrl.searchParams.set(
        "dimensions",
        "day"
      );

      analyticsUrl.searchParams.set(
        "sort",
        "day"
      );

      /**
       * Request analytics from YouTube.
       */
      const analyticsResponse =
        await fetch(
          analyticsUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${tokenData.access_token}`,
            },
          }
        );

      const analyticsData =
        await analyticsResponse.text();

      if (!analyticsResponse.ok) {
        return new Response(
          `YouTube Analytics request failed:\n\n${analyticsData}`,
          {
            status:
              analyticsResponse.status,
          }
        );
      }

      return new Response(
        analyticsData,
        {
          status: 200,

          headers: {
            "Content-Type":
              "application/json",
          },
        }
      );
    }
        /**
     * YouTube subscriber count and growth history.
     *
     * Returns the current subscriber count plus
     * daily subscriber growth data for the last
     * 30 days.
     */
    if (url.pathname === "/youtube/subscribers") {
      const refreshToken =
        await env.OAUTH_KV.get(
          "youtube:refresh_token:owner"
        );

      if (!refreshToken) {
        return new Response(
          "YouTube is not connected.",
          { status: 401 }
        );
      }

      /**
       * Get a fresh Google access token.
       */
      const tokenResponse = await fetch(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",
          },

          body: new URLSearchParams({
            client_id:
              env.YOUTUBE_CLIENT_ID,

            client_secret:
              env.YOUTUBE_CLIENT_SECRET,

            refresh_token:
              refreshToken,

            grant_type:
              "refresh_token",
          }),
        }
      );

      const tokenData =
        (await tokenResponse.json()) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };

      if (
        !tokenResponse.ok ||
        !tokenData.access_token
      ) {
        return new Response(
          `Google token refresh failed: ${
            tokenData.error_description ??
            tokenData.error ??
            "Unknown error"
          }`,
          { status: 400 }
        );
      }

      const accessToken =
        tokenData.access_token;

      /**
       * Get the authenticated channel's
       * current subscriber count.
       */
      const channelUrl = new URL(
        "https://www.googleapis.com/youtube/v3/channels"
      );

      channelUrl.searchParams.set(
        "part",
        "snippet,statistics"
      );

      channelUrl.searchParams.set(
        "mine",
        "true"
      );

      const channelResponse =
        await fetch(
          channelUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${accessToken}`,
            },
          }
        );

      const channelText =
        await channelResponse.text();

      if (!channelResponse.ok) {
        return new Response(
          `YouTube channel request failed:\n\n${channelText}`,
          {
            status:
              channelResponse.status,
          }
        );
      }

      const channelData =
        JSON.parse(channelText) as {
          items?: Array<{
            id?: string;

            snippet?: {
              title?: string;
            };

            statistics?: {
              subscriberCount?: string;
              hiddenSubscriberCount?: boolean;
            };
          }>;
        };

      const channel =
        channelData.items?.[0];

      if (!channel) {
        return new Response(
          "Could not find the authenticated YouTube channel.",
          { status: 404 }
        );
      }

      const currentSubscribers =
        Number(
          channel.statistics?.subscriberCount ??
            0
        );

      /**
       * YouTube Analytics can have processing
       * latency, so use a range ending three
       * days in the past.
       */
      const formatDate = (date: Date) =>
        date.toISOString().slice(0, 10);

      const endDate = new Date();

      endDate.setUTCDate(
        endDate.getUTCDate() - 3
      );

      const startDate = new Date(
        endDate
      );

      startDate.setUTCDate(
        startDate.getUTCDate() - 29
      );

      /**
       * Get daily subscriber gains/losses.
       */
      const analyticsUrl = new URL(
        "https://youtubeanalytics.googleapis.com/v2/reports"
      );

      analyticsUrl.searchParams.set(
        "ids",
        "channel==MINE"
      );

      analyticsUrl.searchParams.set(
        "startDate",
        formatDate(startDate)
      );

      analyticsUrl.searchParams.set(
        "endDate",
        formatDate(endDate)
      );

      analyticsUrl.searchParams.set(
        "metrics",
        "subscribersGained,subscribersLost"
      );

      analyticsUrl.searchParams.set(
        "dimensions",
        "day"
      );

      analyticsUrl.searchParams.set(
        "sort",
        "day"
      );

      const analyticsResponse =
        await fetch(
          analyticsUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${accessToken}`,
            },
          }
        );

      const analyticsText =
        await analyticsResponse.text();

      if (!analyticsResponse.ok) {
        return new Response(
          `YouTube subscriber analytics request failed:\n\n${analyticsText}`,
          {
            status:
              analyticsResponse.status,
          }
        );
      }

      const analyticsData =
        JSON.parse(analyticsText) as {
          rows?: Array<
            [string, number, number]
          >;
        };

      const rows =
        analyticsData.rows ?? [];

      /**
       * Create a lookup for every day returned
       * by YouTube Analytics.
       */
      const dailyChanges =
        new Map<
          string,
          {
            gained: number;
            lost: number;
          }
        >();

      for (const row of rows) {
        dailyChanges.set(
          String(row[0]),
          {
            gained: Number(row[1] ?? 0),
            lost: Number(row[2] ?? 0),
          }
        );
      }

      /**
       * Build a complete 30-day timeline.
       */
      const history: Array<{
        date: string;
        subscribers: number;
        gained: number;
        lost: number;
        net: number;
      }> = [];

      /**
       * Start from the current subscriber count
       * and work backwards.
       */
      let runningSubscribers =
        currentSubscribers;

      const reverseHistory: typeof history =
        [];

      for (let i = 0; i < 30; i++) {
        const date =
          new Date(endDate);

        date.setUTCDate(
          endDate.getUTCDate() - i
        );

        const dateString =
          formatDate(date);

        const change =
          dailyChanges.get(dateString) ?? {
            gained: 0,
            lost: 0,
          };

        const net =
          change.gained -
          change.lost;

        reverseHistory.push({
          date: dateString,
          subscribers:
            runningSubscribers,
          gained:
            change.gained,
          lost:
            change.lost,
          net,
        });

        runningSubscribers -= net;
      }

      history.push(
        ...reverseHistory.reverse()
      );

      return new Response(
        JSON.stringify(
          {
            channelTitle:
              channel.snippet?.title ??
              null,

            currentSubscribers,

            history,

            period: {
              startDate:
                formatDate(startDate),

              endDate:
                formatDate(endDate),

              days: 30,
            },
          },
          null,
          2
        ),
        {
          status: 200,

          headers: {
            "Content-Type":
              "application/json",
          },
        }
      );
    }

    /**
     * YouTube video-level analytics.
     *
     * Supports custom date ranges using:
     *
     * ?days=7
     * ?days=30
     * ?startDate=2026-09-01&endDate=2026-09-19
     */
    if (url.pathname === "/youtube/video-analytics") {
      const refreshToken =
        await env.OAUTH_KV.get(
          "youtube:refresh_token:owner"
        );

      if (!refreshToken) {
        return new Response(
          "YouTube is not connected.",
          { status: 401 }
        );
      }

      /**
       * Get a fresh Google access token.
       */
      const tokenResponse = await fetch(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",
          },

          body: new URLSearchParams({
            client_id:
              env.YOUTUBE_CLIENT_ID,

            client_secret:
              env.YOUTUBE_CLIENT_SECRET,

            refresh_token:
              refreshToken,

            grant_type:
              "refresh_token",
          }),
        }
      );

      const tokenData =
        (await tokenResponse.json()) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };

      if (
        !tokenResponse.ok ||
        !tokenData.access_token
      ) {
        return new Response(
          `Google token refresh failed: ${
            tokenData.error_description ??
            tokenData.error ??
            "Unknown error"
          }`,
          { status: 400 }
        );
      }

      /**
       * Support custom date ranges.
       *
       * Examples:
       *
       * /youtube/video-analytics?days=7
       * /youtube/video-analytics?days=30
       * /youtube/video-analytics?startDate=2026-09-01&endDate=2026-09-19
       *
       * If no endDate is supplied, we end the range
       * three days in the past because YouTube Analytics
       * data can have processing latency.
       */
      const formatDate = (date: Date) =>
        date.toISOString().slice(0, 10);

      const requestedStartDate =
        url.searchParams.get("startDate");

      const requestedEndDate =
        url.searchParams.get("endDate");

      const requestedDays =
        Number(
          url.searchParams.get("days") ?? "7"
        );

      const endDate = requestedEndDate
        ? new Date(
            `${requestedEndDate}T00:00:00Z`
          )
        : new Date();

      if (!requestedEndDate) {
        endDate.setUTCDate(
          endDate.getUTCDate() - 3
        );
      }

      let startDate: Date;

      if (requestedStartDate) {
        startDate = new Date(
          `${requestedStartDate}T00:00:00Z`
        );
      } else {
        const days =
          Number.isFinite(requestedDays) &&
          requestedDays >= 1 &&
          requestedDays <= 365
            ? Math.floor(requestedDays)
            : 7;

        startDate = new Date(
          endDate
        );

        startDate.setUTCDate(
          startDate.getUTCDate() -
            (days - 1)
        );
      }

      if (
        Number.isNaN(startDate.getTime()) ||
        Number.isNaN(endDate.getTime())
      ) {
        return new Response(
          "Invalid date. Use YYYY-MM-DD.",
          { status: 400 }
        );
      }

      if (startDate > endDate) {
        return new Response(
          "startDate cannot be after endDate.",
          { status: 400 }
        );
      }

      /**
       * Request video-level analytics.
       */
      const analyticsUrl = new URL(
        "https://youtubeanalytics.googleapis.com/v2/reports"
      );

      analyticsUrl.searchParams.set(
        "ids",
        "channel==MINE"
      );

      analyticsUrl.searchParams.set(
        "startDate",
        formatDate(startDate)
      );

      analyticsUrl.searchParams.set(
        "endDate",
        formatDate(endDate)
      );

      analyticsUrl.searchParams.set(
        "metrics",
        "views,estimatedMinutesWatched,averageViewDuration,subscribersGained"
      );

      analyticsUrl.searchParams.set(
        "dimensions",
        "video"
      );

      analyticsUrl.searchParams.set(
        "sort",
        "-views"
      );

      analyticsUrl.searchParams.set(
        "maxResults",
        "200"
      );

      const analyticsResponse =
        await fetch(
          analyticsUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${tokenData.access_token}`,
            },
          }
        );

      const analyticsText =
        await analyticsResponse.text();

      if (!analyticsResponse.ok) {
        return new Response(
          `YouTube video analytics request failed:\n\n${analyticsText}`,
          {
            status:
              analyticsResponse.status,
          }
        );
      }

      const analyticsData =
        JSON.parse(analyticsText) as {
          columnHeaders?: Array<{
            name: string;
          }>;
          rows?: Array<Array<string | number>>;
        };

      const rows =
        analyticsData.rows ?? [];

      /**
       * Extract video IDs from the
       * Analytics response.
       */
      const videoIds = rows
        .map((row) => String(row[0]))
        .filter(Boolean);

      if (videoIds.length === 0) {
        return new Response(
          JSON.stringify({
            startDate: formatDate(startDate),
            endDate: formatDate(endDate),
            videos: [],
          }),
          {
            status: 200,

            headers: {
              "Content-Type":
                "application/json",
            },
          }
        );
      }

      /**
       * Retrieve video titles and metadata
       * from the YouTube Data API.
       *
       * The Data API accepts up to 50 video IDs
       * in one request.
       */
      const videosUrl = new URL(
        "https://www.googleapis.com/youtube/v3/videos"
      );

      videosUrl.searchParams.set(
        "part",
        "snippet"
      );

      videosUrl.searchParams.set(
        "id",
        videoIds.slice(0, 50).join(",")
      );

      const videosResponse =
        await fetch(
          videosUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${tokenData.access_token}`,
            },
          }
        );

      const videosText =
        await videosResponse.text();

      if (!videosResponse.ok) {
        return new Response(
          `YouTube video metadata request failed:\n\n${videosText}`,
          {
            status:
              videosResponse.status,
          }
        );
      }

      const videosData =
        JSON.parse(videosText) as {
          items?: Array<{
            id: string;
            snippet?: {
              title?: string;
              publishedAt?: string;
            };
          }>;
        };

      const titleMap =
        new Map<
          string,
          {
            title: string;
            publishedAt?: string;
          }
        >();

      for (
        const video of
          videosData.items ?? []
      ) {
        titleMap.set(
          video.id,
          {
            title:
              video.snippet?.title ??
              "Untitled",

            publishedAt:
              video.snippet?.publishedAt,
          }
        );
      }

      /**
       * Convert Analytics rows into
       * a clean video-level response.
       */
      const videos = rows.map(
        (row) => {
          const videoId =
            String(row[0]);

          const metadata =
            titleMap.get(videoId);

          return {
            videoId,

            title:
              metadata?.title ??
              "Unknown video",

            publishedAt:
              metadata?.publishedAt ??
              null,

            views:
              Number(row[1] ?? 0),

            estimatedMinutesWatched:
              Number(row[2] ?? 0),

            averageViewDuration:
              Number(row[3] ?? 0),

            subscribersGained:
              Number(row[4] ?? 0),
          };
        }
      );

      return new Response(
        JSON.stringify(
          {
            startDate:
              formatDate(startDate),

            endDate:
              formatDate(endDate),

            videos,
          },
          null,
          2
        ),
        {
          status: 200,

          headers: {
            "Content-Type":
              "application/json",
          },
        }
      );
    }

    /**
     * YouTube recent videos.
     *
     * Uses the YouTube Data API to retrieve the
     * channel's newest uploads, including videos
     * with zero analytics activity.
     */
    if (url.pathname === "/youtube/recent-videos") {
      const refreshToken =
        await env.OAUTH_KV.get(
          "youtube:refresh_token:owner"
        );

      if (!refreshToken) {
        return new Response(
          "YouTube is not connected.",
          { status: 401 }
        );
      }

      /**
       * Get a fresh Google access token.
       */
      const tokenResponse = await fetch(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",
          },

          body: new URLSearchParams({
            client_id:
              env.YOUTUBE_CLIENT_ID,

            client_secret:
              env.YOUTUBE_CLIENT_SECRET,

            refresh_token:
              refreshToken,

            grant_type:
              "refresh_token",
          }),
        }
      );

      const tokenData =
        (await tokenResponse.json()) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };

      if (
        !tokenResponse.ok ||
        !tokenData.access_token
      ) {
        return new Response(
          `Google token refresh failed: ${
            tokenData.error_description ??
            tokenData.error ??
            "Unknown error"
          }`,
          { status: 400 }
        );
      }

      /**
       * Number of recent videos to retrieve.
       * Default: 10
       * Maximum: 50.
       */
      const requestedLimit =
        Number(
          url.searchParams.get("limit") ?? "10"
        );

      const limit =
        Number.isFinite(requestedLimit) &&
        requestedLimit >= 1 &&
        requestedLimit <= 50
          ? Math.floor(requestedLimit)
          : 10;

      const accessToken =
        tokenData.access_token;

      /**
       * Get the authenticated channel's
       * uploads playlist.
       */
      const channelUrl = new URL(
        "https://www.googleapis.com/youtube/v3/channels"
      );

      channelUrl.searchParams.set(
        "part",
        "contentDetails,snippet"
      );

      channelUrl.searchParams.set(
        "mine",
        "true"
      );

      const channelResponse =
        await fetch(
          channelUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${accessToken}`,
            },
          }
        );

      const channelText =
        await channelResponse.text();

      if (!channelResponse.ok) {
        return new Response(
          `YouTube channel request failed:\n\n${channelText}`,
          {
            status:
              channelResponse.status,
          }
        );
      }

      const channelData =
        JSON.parse(channelText) as {
          items?: Array<{
            id: string;

            snippet?: {
              title?: string;
            };

            contentDetails?: {
              relatedPlaylists?: {
                uploads?: string;
              };
            };
          }>;
        };

      const channel =
        channelData.items?.[0];

      const uploadsPlaylistId =
        channel?.contentDetails
          ?.relatedPlaylists
          ?.uploads;

      if (!uploadsPlaylistId) {
        return new Response(
          "Could not find the channel uploads playlist.",
          { status: 400 }
        );
      }

      /**
       * Get the newest uploads.
       */
      const playlistUrl = new URL(
        "https://www.googleapis.com/youtube/v3/playlistItems"
      );

      playlistUrl.searchParams.set(
        "part",
        "snippet,contentDetails,status"
      );

      playlistUrl.searchParams.set(
        "playlistId",
        uploadsPlaylistId
      );

      playlistUrl.searchParams.set(
        "maxResults",
        String(limit)
      );

      const playlistResponse =
        await fetch(
          playlistUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${accessToken}`,
            },
          }
        );

      const playlistText =
        await playlistResponse.text();

      if (!playlistResponse.ok) {
        return new Response(
          `YouTube uploads request failed:\n\n${playlistText}`,
          {
            status:
              playlistResponse.status,
          }
        );
      }

      const playlistData =
        JSON.parse(playlistText) as {
          items?: Array<{
            contentDetails?: {
              videoId?: string;
            };

            snippet?: {
              title?: string;
              publishedAt?: string;

              thumbnails?: {
                high?: {
                  url?: string;
                };
              };
            };

            status?: {
              privacyStatus?: string;
            };
          }>;
        };

      const videoIds =
        (playlistData.items ?? [])
          .map(
            (item) =>
              item.contentDetails?.videoId
          )
          .filter(
            (id): id is string =>
              Boolean(id)
          );

      if (videoIds.length === 0) {
        return new Response(
          JSON.stringify(
            {
              channelTitle:
                channel?.snippet?.title ??
                null,

              videos: [],
            },
            null,
            2
          ),
          {
            status: 200,

            headers: {
              "Content-Type":
                "application/json",
            },
          }
        );
      }

      /**
       * Get detailed video metadata and
       * cumulative statistics.
       */
      const recentVideosUrl = new URL(
        "https://www.googleapis.com/youtube/v3/videos"
      );

      recentVideosUrl.searchParams.set(
        "part",
        "snippet,contentDetails,statistics,status"
      );

      recentVideosUrl.searchParams.set(
        "id",
        videoIds.join(",")
      );

      const recentVideosResponse =
        await fetch(
          recentVideosUrl.toString(),
          {
            headers: {
              Authorization:
                `Bearer ${accessToken}`,
            },
          }
        );

      const recentVideosText =
        await recentVideosResponse.text();

      if (!recentVideosResponse.ok) {
        return new Response(
          `YouTube video details request failed:\n\n${recentVideosText}`,
          {
            status:
              recentVideosResponse.status,
          }
        );
      }

      const recentVideosData =
        JSON.parse(recentVideosText) as {
          items?: Array<{
            id: string;

            snippet?: {
              title?: string;
              publishedAt?: string;
              channelTitle?: string;

              thumbnails?: {
                high?: {
                  url?: string;
                };
              };
            };

            contentDetails?: {
              duration?: string;
            };

            statistics?: {
              viewCount?: string;
              likeCount?: string;
              commentCount?: string;
            };

            status?: {
              privacyStatus?: string;
            };
          }>;
        };

      /**
       * Convert the API response into a
       * clean recent-videos response.
       */
      const videos =
        (recentVideosData.items ?? [])
          .map((video) => ({
            videoId:
              video.id,

            title:
              video.snippet?.title ??
              "Untitled",

            publishedAt:
              video.snippet?.publishedAt ??
              null,

            privacyStatus:
              video.status?.privacyStatus ??
              "unknown",

            views:
              Number(
                video.statistics?.viewCount ??
                  0
              ),

            likes:
              Number(
                video.statistics?.likeCount ??
                  0
              ),

            comments:
              Number(
                video.statistics?.commentCount ??
                  0
              ),

            duration:
              video.contentDetails
                ?.duration ??
              null,

            channelTitle:
              video.snippet?.channelTitle ??
              channel?.snippet?.title ??
              null,

            thumbnail:
              video.snippet?.thumbnails
                ?.high?.url ??
              null,
          }))
          .sort(
            (a, b) =>
              new Date(
                b.publishedAt ?? 0
              ).getTime() -
              new Date(
                a.publishedAt ?? 0
              ).getTime()
          );

      return new Response(
        JSON.stringify(
          {
            channelTitle:
              channel?.snippet?.title ??
              null,

            count:
              videos.length,

            videos,
          },
          null,
          2
        ),
        {
          status: 200,

          headers: {
            "Content-Type":
              "application/json",
          },
        }
      );
    }

    /**
     * Existing MCP OAuth authorization.
     */
    if (url.pathname !== "/authorize") {
      return new Response(
        "Not found",
        { status: 404 }
      );
    }

    let oauthRequest: AuthRequest;

    try {
      oauthRequest =
        await env.OAUTH_PROVIDER.parseAuthRequest(
          request
        );
    } catch (error) {
      if (
        !(error instanceof AuthorizationError)
      ) {
        throw error;
      }

      if (!error.redirectUri) {
        return new Response(
          error.description,
          { status: 400 }
        );
      }

      const redirect = new URL(
        error.redirectUri
      );

      redirect.searchParams.set(
        "error",
        error.code
      );

      redirect.searchParams.set(
        "error_description",
        error.description
      );

      if (error.state) {
        redirect.searchParams.set(
          "state",
          error.state
        );
      }

      if (error.issuer) {
        redirect.searchParams.set(
          "iss",
          error.issuer
        );
      }

      return Response.redirect(
        redirect.toString(),
        302
      );
    }

    const client =
      await env.OAUTH_PROVIDER.lookupClient(
        oauthRequest.clientId
      );

    if (!client) {
      return new Response(
        "Unknown OAuth client",
        { status: 400 }
      );
    }

    /*
     * TEMPORARY OWNER AUTHORIZATION
     *
     * This currently grants access to our own MCP server.
     * We will replace this with proper user authentication
     * before public/multi-user release.
     */
    const grantedScopes =
      oauthRequest.scope.filter(
        (scope) =>
          scope === "mcp:read"
      );

    const { redirectTo } =
      await env.OAUTH_PROVIDER.completeAuthorization({
        request: oauthRequest,

        userId: "owner",

        metadata: {
          clientName:
            client.clientName,
        },

        scope: grantedScopes,

        props: {
          userId: "owner",
          displayName: "Owner",
        },
      });

    return Response.redirect(
      redirectTo,
      302
    );
  },
};
const routedHandler = {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/generated/")) {
      return imageHandler.fetch(request, env);
    }

    return defaultHandler.fetch(request, env);
  },
};
export default new OAuthProvider<Env>({
  apiRoute: "/mcp",

  apiHandler,

  defaultHandler: routedHandler,

  authorizeEndpoint: "/authorize",

  tokenEndpoint: "/oauth/token",

  scopesSupported: [
    "mcp:read",
  ],

  resourceMetadata: {
    resource:
      "https://divine-recipe-bc26.dikeebuka18.workers.dev/mcp",

    authorization_servers: [
      "https://divine-recipe-bc26.dikeebuka18.workers.dev",
    ],

    scopes_supported: [
      "mcp:read",
    ],

    resource_name:
      "Kodhak Core MCP",
  },

  clientIdMetadataDocumentEnabled:
    true,

 clientRegistrationEndpoint:
  "/oauth/register",

onError: (error) => {
  console.log("OAUTH ERROR:", {
    code: error.code,
    description: error.description,
    status: error.status,
    internal: error.internal,
  });
},
});