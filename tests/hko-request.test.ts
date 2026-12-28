import { describe, expect, test, vi } from "vitest";
import { fetchHko } from "../src/shared/hko-request";

const HKO_URL =
  "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc";

describe("HKO request policy", () => {
  test("rejects URLs outside approved HKO origins", async () => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(fetchHko("https://example.com/track.xml", { fetchImpl })).rejects.toThrow(
      "Untrusted HKO URL"
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("requires HTTPS even for approved HKO hosts", async () => {
    await expect(fetchHko("http://www.weather.gov.hk/track.xml")).rejects.toThrow(
      "Untrusted HKO URL"
    );
  });

  test("allows only the OCF station data path on the additional official host", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response(200));
    await expect(
      fetchHko("https://maps.weather.gov.hk/ocf/dat/HKO.xml", { fetchImpl })
    ).resolves.toMatchObject({ ok: true });
    await expect(fetchHko("https://maps.weather.gov.hk/other", { fetchImpl })).rejects.toThrow(
      "Untrusted HKO URL"
    );
    await expect(
      fetchHko("https://maps.weather.gov.hk/ocf/dat/HKO.xml?other=1", { fetchImpl })
    ).rejects.toThrow("Untrusted HKO URL");
  });

  test("passes request headers such as byte ranges", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response(206));

    await fetchHko(HKO_URL, { fetchImpl, headers: { Range: "bytes=0-99" } });

    expect(fetchImpl).toHaveBeenCalledWith(
      HKO_URL,
      expect.objectContaining({ headers: { Range: "bytes=0-99" } })
    );
  });

  test("retries transient HTTP responses", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(response(200));

    await expect(fetchHko(HKO_URL, { fetchImpl, retryDelaysMs: [0, 0] })).resolves.toMatchObject({
      ok: true
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test("does not retry ordinary client errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(response(404));

    await expect(fetchHko(HKO_URL, { fetchImpl, retryDelaysMs: [0, 0] })).rejects.toThrow(
      "HKO request failed: 404"
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  test("aborts a request after the finite timeout", async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("Mock fetch aborted"));
        });
      });
    });

    await expect(fetchHko(HKO_URL, { fetchImpl, retryDelaysMs: [], timeoutMs: 1 })).rejects.toThrow(
      "timed out"
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  test("keeps the timeout active while reading the response body", async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => {
      const stream = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
        }
      });
      return Promise.resolve(new Response(stream));
    });
    await expect(
      fetchHko(HKO_URL, {
        fetchImpl,
        retryDelaysMs: [],
        timeoutMs: 5,
        readResponse: (response) => response.text()
      })
    ).rejects.toThrow("timed out");
  });

  test("retries a transient failure while reading the response body", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        text: () => Promise.reject(new TypeError("Body disconnected"))
      } as Response)
      .mockResolvedValueOnce(new Response("complete"));
    await expect(
      fetchHko(HKO_URL, {
        fetchImpl,
        retryDelaysMs: [0],
        readResponse: (response) => response.text()
      })
    ).resolves.toBe("complete");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

function response(status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status
  } as Response;
}
