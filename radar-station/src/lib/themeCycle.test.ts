import { describe, it, expect } from 'vitest';
import { nextTheme } from './themeCycle';

describe('nextTheme', () => {
	it('vier Zustände im Kreis', () => {
		expect(nextTheme('day', false)).toEqual({ theme: 'dusk', coast: null });
		expect(nextTheme('dusk', false)).toEqual({ theme: 'night', coast: 'on' });
		expect(nextTheme('night', true)).toEqual({ theme: 'night', coast: 'off' });
		expect(nextTheme('night', false)).toEqual({ theme: 'day', coast: 'restore' });
	});
});
