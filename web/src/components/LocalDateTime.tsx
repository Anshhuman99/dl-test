'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function LocalDateTime({ value }: { value: string }) {
  const hydrated = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const date = new Date(value);
  const text = hydrated
    ? date.toLocaleString()
    : date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  return <time dateTime={value}>{text}</time>;
}
