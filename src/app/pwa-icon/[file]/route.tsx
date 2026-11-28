import { ImageResponse } from "next/og";
import { AppIcon } from "@/lib/app-icon";

// The home-screen icons named in the web app manifest: /pwa-icon/192.png and /pwa-icon/512.png. They never change
// between deploys, so both are made once at build time and served as plain files (no function runs per request);
// any other name is a 404.
const SIZES: Record<string, number> = { "192.png": 192, "512.png": 512 };

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(SIZES).map((file) => ({ file }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const size = SIZES[file];
  if (!size) return new Response("Not found", { status: 404 });
  return new ImageResponse(<AppIcon size={size} />, { width: size, height: size });
}
