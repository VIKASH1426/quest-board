import type { Metadata, Viewport } from "next";
import { Alegreya_Sans, Cinzel, IM_Fell_English_SC, Inter, JetBrains_Mono } from "next/font/google";
import { Providers } from "@/components/Providers";
import "./globals.css";

// Same fonts as Guild Hall. next/font downloads them once at build time and serves them locally.
const fell = IM_Fell_English_SC({ weight: "400", subsets: ["latin"], variable: "--font-fell" });
const alegreya = Alegreya_Sans({ weight: ["400", "500", "700"], subsets: ["latin"], variable: "--font-alegreya" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
// The Legion room (step 20): same next/font route, so no runtime call to Google.
const cinzel = Cinzel({ weight: ["500", "700"], subsets: ["latin"], variable: "--font-cinzel" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "Quest Board",
  description: "Post coding quests, approve plans and watch your agents work.",
};
export const viewport: Viewport = { themeColor: "#10152a", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fell.variable} ${alegreya.variable} ${jetbrains.variable} ${cinzel.variable} ${inter.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
