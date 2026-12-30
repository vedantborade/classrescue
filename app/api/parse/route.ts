import { NextResponse } from 'next/server';
import { TODAY_DATA } from '@/lib/data';
import { parseWithGeminiOrFallback } from '@/lib/parse/gemini';
import { parseRequestSchema } from '@/lib/parse/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsedInput = parseRequestSchema.safeParse(body);
  if (!parsedInput.success) {
    const firstMsg = parsedInput.error.issues[0]?.message ?? 'Invalid message.';
    return NextResponse.json({ error: firstMsg }, { status: 400 });
  }

  const result = await parseWithGeminiOrFallback(parsedInput.data.message, TODAY_DATA);
  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
