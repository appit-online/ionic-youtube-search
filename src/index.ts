import { searchVideo } from './lib/search';

export const Name = (name: string) => `Hello ${name}`;

export function search(searchQuery: string, opts?: { duration?: 'under' | 'between' | 'over' | string }) {
  return searchVideo(searchQuery, opts);
}
