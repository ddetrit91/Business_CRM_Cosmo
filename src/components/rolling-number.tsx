"use client";

import NumberFlow from "@number-flow/react";
import { formatNumber } from "./format";

/** В новом виде число плавно перелистывается при смене периода, в прежнем меняется сразу. */
export const RollingNumber = ({ value, isAnimated }: { value: number; isAnimated: boolean }) =>
  isAnimated ? <NumberFlow value={value} locales="ru-RU" /> : formatNumber(value);
