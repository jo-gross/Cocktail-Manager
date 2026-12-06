import { FaGlassMartiniAlt } from 'react-icons/fa';

/**
 * Tile behind uploaded glass images. Glass images are often line drawings: JPEGs with a white background or
 * transparent PNGs with black lines. On a light tile with rounded corners both read as intended in dark mode too
 * (no hard white square, no black lines on a dark card); photos simply cover the tile.
 */
export const GLASS_IMAGE_TILE_CLASS = 'bg-white';

export default function DefaultGlassIcon() {
  return (
    <div className={'flex h-full w-full items-center justify-center bg-base-200'}>
      <FaGlassMartiniAlt className={'h-full w-full p-3 text-base-content/70'} />
    </div>
  );
}
