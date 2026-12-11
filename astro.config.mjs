import { defineConfig } from 'astro/config';

// Fully static output: the site is rebuilt whenever the data fetchers commit new data.
export default defineConfig({
  output: 'static',
});
