"use client";

import { motion, MotionConfig, type HTMLMotionProps, type Variants } from "motion/react";
import type { ReactNode } from "react";

/** Soft, decelerating curve used everywhere so motion feels like one system. */
export const EASE = [0.2, 0.8, 0.2, 1] as const;

/**
 * reducedMotion="user": people who ask their OS for less motion keep fades but
 * lose transforms and loops. Nothing here is needed to understand the UI.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

interface RevealProps extends Omit<HTMLMotionProps<"div">, "initial" | "animate" | "transition"> {
  delay?: number;
  y?: number;
}

/** Fade and rise on mount. */
export function Reveal({ delay = 0, y = 18, children, ...rest }: RevealProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay, ease: EASE }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

const container = (gap: number, delay: number): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: gap, delayChildren: delay } },
});
const item: Variants = {
  hidden: { opacity: 0, y: 20, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.55, ease: EASE } },
};

/** Parent that staggers its <StaggerItem> children in. */
export function Stagger({
  gap = 0.07,
  delay = 0,
  className,
  children,
}: {
  gap?: number;
  delay?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div className={className} variants={container(gap, delay)} initial="hidden" animate="show">
      {children}
    </motion.div>
  );
}

export function StaggerItem({ className, children, ...rest }: Omit<HTMLMotionProps<"div">, "variants">) {
  return (
    <motion.div className={className} variants={item} {...rest}>
      {children}
    </motion.div>
  );
}

/** Gentle looping float for decorative art. */
export function Float({
  children,
  className,
  amplitude = 10,
  duration = 7,
  rotate = 0,
}: {
  children: ReactNode;
  className?: string;
  amplitude?: number;
  duration?: number;
  rotate?: number;
}) {
  return (
    <motion.div
      className={className}
      animate={{ y: [0, -amplitude, 0], rotate: rotate ? [0, rotate, 0] : 0 }}
      transition={{ duration, repeat: Infinity, ease: "easeInOut" }}
    >
      {children}
    </motion.div>
  );
}
