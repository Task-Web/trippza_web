import { NextRequest } from "next/server";
import { handleTrippzaApi } from "@/lib/trippza-engine";

type Params = { params: Promise<{ path?: string[] }> };

export async function GET(request: NextRequest, context: Params) {
  const params = await context.params;
  return handleTrippzaApi(request, params.path || []);
}

export async function POST(request: NextRequest, context: Params) {
  const params = await context.params;
  return handleTrippzaApi(request, params.path || []);
}

export async function DELETE(request: NextRequest, context: Params) {
  const params = await context.params;
  return handleTrippzaApi(request, params.path || []);
}
