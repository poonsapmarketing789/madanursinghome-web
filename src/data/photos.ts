import type { ImageMetadata } from 'astro';

const modules = import.meta.glob<{ default: ImageMetadata }>('../assets/photos/*.{jpg,png}', { eager: true });

export function photo(name: string): ImageMetadata {
  const key = Object.keys(modules).find((k) => k.includes(`/${name}.`));
  if (!key) throw new Error(`Missing photo: ${name}`);
  return modules[key].default;
}
