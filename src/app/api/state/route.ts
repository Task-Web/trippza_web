import { NextRequest } from "next/server";
import { getUserId, createResponseWithCookie } from "@/lib/cookies";
import { stateStore } from "@/lib/state-store";
import { fileStore } from "@/lib/file-store";
import { StateResponse, StateRequest, StatePatchRequest } from "@/lib/types";
import { initializeTrippzaData, sanitizeTrippzaState } from "@/lib/trippza-engine";

export async function GET(request: NextRequest) {
  const userId = await getUserId(request);
  const state = await stateStore.getState(userId);
  const response: StateResponse = {
    user_id: userId,
    state: sanitizeTrippzaState(state as unknown as Record<string, unknown>) as StateResponse["state"]
  };
  return createResponseWithCookie(response, userId);
}

export async function PUT(request: NextRequest) {
  const userId = await getUserId(request);
  let payload: StateRequest;
  try {
    payload = await request.json();
  } catch {
    return createResponseWithCookie({ detail: "Invalid JSON body" }, userId, 400);
  }

  const data = initializeTrippzaData(payload.data || {});
  const state = await stateStore.replaceState(userId, {
    data,
    note: payload.note ?? "Loaded Trippza initial state",
    meta: payload.meta
  });

  const response: StateResponse = {
    user_id: userId,
    state: sanitizeTrippzaState(state as unknown as Record<string, unknown>) as StateResponse["state"]
  };
  return createResponseWithCookie(response, userId);
}

export async function PATCH(request: NextRequest) {
  const userId = await getUserId(request);
  let payload: StatePatchRequest;
  try {
    payload = await request.json();
  } catch {
    return createResponseWithCookie({ detail: "Invalid JSON body" }, userId, 400);
  }
  const state = await stateStore.patchState(userId, payload.data || {}, payload.note);
  const response: StateResponse = {
    user_id: userId,
    state: sanitizeTrippzaState(state as unknown as Record<string, unknown>) as StateResponse["state"]
  };
  return createResponseWithCookie(response, userId);
}

export async function DELETE(request: NextRequest) {
  const userId = await getUserId(request);
  await fileStore.deleteUserFiles(userId);
  const state = await stateStore.resetState(userId);
  const response: StateResponse = {
    user_id: userId,
    state: sanitizeTrippzaState(state as unknown as Record<string, unknown>) as StateResponse["state"]
  };
  return createResponseWithCookie(response, userId);
}
