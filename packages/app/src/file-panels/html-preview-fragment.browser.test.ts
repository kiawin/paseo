import invariant from "tiny-invariant";
import { describe, expect, it } from "vitest";
import { withPreviewCsp } from "@/file-panels/html-preview-csp";

// A document tall enough that scrolling to the anchor moves the frame, so a real
// same-document jump is distinguishable from a navigation that lands at offset 0.
const DOCUMENT = `<a id="link" href="#section">Jump</a><h2 id="section" style="margin-top:2000px">Section</h2>`;

async function clickTheLink(previewDocument: string, host = document) {
  const frame = document.createElement("iframe");
  // Allow access to the frame so the test can observe navigation and scrolling.
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.srcdoc = previewDocument;
  await new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
    host.body.appendChild(frame);
  });

  let reloaded = false;
  frame.addEventListener("load", () => {
    reloaded = true;
  });
  const link = frame.contentDocument?.getElementById("link");
  invariant(link, "the preview document declares the link this test clicks");
  (link as HTMLAnchorElement).click();
  await new Promise((resolve) => setTimeout(resolve, 500));

  const result = {
    reloaded,
    url: frame.contentDocument?.URL,
    scrolled: (frame.contentWindow?.scrollY ?? 0) > 0,
  };
  frame.remove();
  return result;
}

describe("preview fragment links", () => {
  it("scrolls the preview instead of navigating it away", async () => {
    expect(await clickTheLink(withPreviewCsp(DOCUMENT, "about:srcdoc"))).toEqual({
      reloaded: false,
      url: "about:srcdoc#section",
      scrolled: true,
    });
  });

  // What the base element in the prologue exists to defeat. Without it a srcdoc
  // document resolves `#section` against the parent page's URL, so the click is a
  // cross-document navigation: the preview is torn down and the app's own URL is
  // loaded into a frame that has no origin to load it with, leaving the pane blank.
  it("would otherwise leave the preview for the parent page's URL", async () => {
    // Give the preview a real host URL without Vitest's session and iframe parameters.
    // Navigating to the runner URL would start another tester on the same channel.
    const hostUrl = URL.createObjectURL(
      new Blob(["<!doctype html><title>Preview host</title>"], { type: "text/html" }),
    );
    const hostFrame = document.createElement("iframe");
    hostFrame.setAttribute("sandbox", "allow-same-origin");
    hostFrame.src = hostUrl;
    try {
      await new Promise((resolve) => {
        hostFrame.addEventListener("load", resolve, { once: true });
        document.body.appendChild(hostFrame);
      });
      const host = hostFrame.contentDocument;
      invariant(host, "the preview host document is available");
      const result = await clickTheLink(`<!doctype html>${DOCUMENT}`, host);

      expect(result.reloaded).toBe(true);
      expect(result.url).toBe(`${hostUrl}#section`);
      expect(result.scrolled).toBe(false);
    } finally {
      hostFrame.remove();
      URL.revokeObjectURL(hostUrl);
    }
  });
});
