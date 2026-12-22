import type { AppletCtx } from "@rightplace/applet-sdk/v2";

/** Opens a web address in RightPlace's browser, or in the system's when that is not there. */
export async function openWebLink(ctx: AppletCtx, url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  const openTool = ctx.sdk.workspaces?.openAppletTool;
  if (openTool) {
    try {
      await openTool({ appletId: "@rightplace/browser", seed: { url } });
      return;
    } catch (error) {
      console.warn("[chat] in-app browser unavailable, using the default browser:", error);
    }
  }
  await ctx.sdk.openExternal?.(url)?.catch(() => {});
}
