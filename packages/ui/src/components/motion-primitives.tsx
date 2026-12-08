'use client';

import { motion, useReducedMotion } from 'framer-motion';
import * as React from 'react';
import { cn } from '../lib/cn';

export const SAKURA_EASE = [0.16, 1, 0.3, 1] as const;

export function PageTransition({
  children,
  className,
  stagger = true,
}: {
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly stagger?: boolean;
}): React.ReactElement {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={stagger ? { opacity: 0 } : { opacity: 0, y: 34 }}
      animate={stagger ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={{ duration: stagger ? 0.4 : 0.92, ease: SAKURA_EASE }}
      className={cn(stagger && 'sakura-stagger', className)}
    >
      {children}
    </motion.div>
  );
}

export function RevealUp({
  children,
  delay = 0.05,
  y = 34,
  duration = 0.95,
  inView = false,
  className,
}: {
  readonly children: React.ReactNode;
  readonly delay?: number;
  readonly y?: number;
  readonly duration?: number;
  readonly inView?: boolean;
  readonly className?: string;
}): React.ReactElement {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  if (inView) {
    return (
      <motion.div
        initial={{ opacity: 0, y }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.08 }}
        transition={{ duration, delay, ease: SAKURA_EASE }}
        style={{ willChange: 'transform, opacity' }}
        className={cn(className)}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration, delay, ease: SAKURA_EASE }}
      style={{ willChange: 'transform, opacity' }}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGroup({
  children,
  delayStep = 0.14,
  initialDelay = 0.05,
  inView = false,
  className,
}: {
  readonly children: React.ReactNode;
  readonly delayStep?: number;
  readonly initialDelay?: number;
  readonly inView?: boolean;
  readonly className?: string;
}): React.ReactElement {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  const variants = {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: delayStep,
        delayChildren: initialDelay,
      },
    },
  };

  if (inView) {
    return (
      <motion.div
        variants={variants}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.08 }}
        className={cn(className)}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      variants={variants}
      initial="hidden"
      animate="visible"
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  y = 34,
  duration = 0.92,
  className,
}: {
  readonly children: React.ReactNode;
  readonly y?: number;
  readonly duration?: number;
  readonly className?: string;
}): React.ReactElement {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration, ease: SAKURA_EASE },
        },
      }}
      style={{ willChange: 'transform, opacity' }}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
}
