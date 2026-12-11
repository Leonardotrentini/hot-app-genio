import { NextResponse } from "next/server";
import { backfillDetectedChats } from "@/lib/vault";

export const maxDuration = 60;

/** Preenche detected_chats consultando getChat/getChatMember dos canais vinculados e cofres já conhecidos. */
export async function POST() {
  return NextResponse.json(await backfillDetectedChats());
}
