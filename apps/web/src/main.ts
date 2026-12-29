import { mount } from 'svelte';
import '@fontsource-variable/golos-text';
import './app.css';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) {
  throw new Error('Элемент #app не найден');
}

mount(App, { target });
