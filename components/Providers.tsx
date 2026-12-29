"use client";
import { MotionConfig } from "motion/react";

// reducedMotion="user": if the OS asks for less motion, Motion skips movement and keeps only fades.
export function Providers({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
