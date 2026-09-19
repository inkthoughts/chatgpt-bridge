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
}

const RENDER_MCP_URL =
  "https://chatgpt-bridge-buu2.onrender.com/mcp";

/**
 * Handles authenticated MCP requests.
 *
 * Claude sends its OAuth access token here.
 * Cloudflare OAuthProvider validates that token first.
 * We then forward the request to our existing Render MCP server
 * using the Render server's private bearer token.
 */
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

    return fetch(proxyRequest);
  },
};

/**
 * Handles OAuth authorization.
 */
const defaultHandler = {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname !== "/authorize") {
      return new Response("Not found", {
        status: 404,
      });
    }

    let oauthRequest: AuthRequest;

    try {
      oauthRequest =
        await env.OAUTH_PROVIDER.parseAuthRequest(
          request
        );
    } catch (error) {
      if (!(error instanceof AuthorizationError)) {
        throw error;
      }

      if (!error.redirectUri) {
        return new Response(error.description, {
          status: 400,
        });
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
     * before connecting Claude.
     */
    const grantedScopes =
      oauthRequest.scope.filter(
        (scope) => scope === "mcp:read"
      );

    const { redirectTo } =
      await env.OAUTH_PROVIDER.completeAuthorization({
        request: oauthRequest,

        userId: "owner",

        metadata: {
          clientName: client.clientName,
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

export default new OAuthProvider<Env>({
  apiRoute: "/mcp",

  apiHandler,

  defaultHandler,

  authorizeEndpoint: "/authorize",

  tokenEndpoint: "/oauth/token",

  scopesSupported: ["mcp:read"],

  resourceMetadata: {
    resource:
      "https://divine-recipe-bc26.dikeebuka18.workers.dev/mcp",

    authorization_servers: [
      "https://divine-recipe-bc26.dikeebuka18.workers.dev",
    ],

    scopes_supported: ["mcp:read"],

    resource_name: "ChatGPT Bridge MCP",
  },

  clientIdMetadataDocumentEnabled: true,

  clientRegistrationEndpoint:
    "/oauth/register",
});