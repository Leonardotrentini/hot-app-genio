import { describe, expect, it, vi } from "vitest";
import { InputFile } from "grammy";
import { downloadForUpload, sendSingleMedia } from "@/lib/channel-posts";

const URL_VIDEO = "https://abc.supabase.co/storage/v1/object/public/previas-media/previas/2026-12-17/x.mp4";
const opts = { caption: "oi", parse_mode: "HTML" as const };

function api(primeiroErro?: string) {
  let chamadas = 0;
  const send = vi.fn(async () => {
    chamadas += 1;
    if (primeiroErro && chamadas === 1) throw new Error(primeiroErro);
    return { message_id: 7 };
  });
  return { sendPhoto: send, sendVideo: send, sendDocument: send };
}

const fetcherOk = (bytes = 1000, extraHeaders: Record<string, string> = {}) =>
  vi.fn(async () => new Response(new Uint8Array(bytes), { status: 200, headers: extraHeaders })) as unknown as typeof fetch;

describe("mídia por link", () => {
  it("link que o Telegram baixa: manda o link e não baixa nada", async () => {
    const a = api();
    const f = fetcherOk();
    expect(await sendSingleMedia(a, "-100", "video", URL_VIDEO, opts, f)).toEqual({ message_id: 7 });
    expect(a.sendVideo).toHaveBeenCalledTimes(1);
    expect(a.sendVideo.mock.calls[0]).toEqual(["-100", URL_VIDEO, opts]);
    expect(f).not.toHaveBeenCalled();
  });

  it("Telegram não consegue baixar (acima de 20 MB): o servidor baixa e envia o arquivo", async () => {
    const a = api("Call to 'sendVideo' failed! (400: Bad Request: failed to get HTTP URL content)");
    const f = fetcherOk(30_000);
    const r = await sendSingleMedia(a, "-100", "video", URL_VIDEO, opts, f);
    expect(r).toEqual({ message_id: 7 });
    expect(a.sendVideo).toHaveBeenCalledTimes(2);
    const [, arquivo, o] = a.sendVideo.mock.calls[1] as unknown as [string, InputFile, object];
    expect(arquivo).toBeInstanceOf(InputFile);
    expect(arquivo.filename).toBe("x.mp4");
    expect(o).toEqual(opts);
  });

  it("outros erros e file_id não tentam baixar", async () => {
    const f = fetcherOk();
    await expect(sendSingleMedia(api("Bad Request: chat not found"), "-100", "video", URL_VIDEO, opts, f)).rejects.toThrow(/chat not found/);
    await expect(
      sendSingleMedia(api("Bad Request: failed to get HTTP URL content"), "-100", "video", "BAACAgEAAxkFILE", opts, f),
    ).rejects.toThrow(/HTTP URL/);
    expect(f).not.toHaveBeenCalled();
  });

  it("recusa acima de 50 MB, link inseguro e erro HTTP", async () => {
    await expect(downloadForUpload(URL_VIDEO, fetcherOk(10, { "content-length": String(60 * 1024 * 1024) }))).rejects.toThrow(/50 MB/);
    await expect(downloadForUpload("http://abc.com/x.mp4", fetcherOk())).rejects.toThrow(/HTTPS/);
    await expect(downloadForUpload("https://127.0.0.1/x.mp4", fetcherOk())).rejects.toThrow(/bloqueada/);
    const f404 = vi.fn(async () => new Response("nada", { status: 404 })) as unknown as typeof fetch;
    await expect(downloadForUpload(URL_VIDEO, f404)).rejects.toThrow(/HTTP 404/);
  });
});
