import { handlePushDispatchRequest } from './lib.ts';

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};

Deno.serve(async (req: Request) => {
  return handlePushDispatchRequest(req, {
    PUSH_DISPATCH_SECRET: Deno.env.get('PUSH_DISPATCH_SECRET'),
    SUPABASE_URL: Deno.env.get('SUPABASE_URL'),
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    FIREBASE_PROJECT_ID: Deno.env.get('FIREBASE_PROJECT_ID'),
    FIREBASE_CLIENT_EMAIL: Deno.env.get('FIREBASE_CLIENT_EMAIL'),
    FIREBASE_PRIVATE_KEY: Deno.env.get('FIREBASE_PRIVATE_KEY'),
  });
});
