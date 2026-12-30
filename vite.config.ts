import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit()],
	server: {
		proxy: {
			'/formats': 'http://localhost:8787',
			'/config': 'http://localhost:8787',
			'/health': 'http://localhost:8787',
			'/webhook': 'http://localhost:8787',
			'/send': 'http://localhost:8787',
			'/discord': 'http://localhost:8787',
			'/push': 'http://localhost:8787'
		}
	}
});
