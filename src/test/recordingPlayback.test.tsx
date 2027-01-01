import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RecordingPlayback } from '../shared/audio/RecordingPlayback';

function mockRect(el: HTMLElement, left = 100, width = 240) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: 0,
    left,
    top: 0,
    right: left + width,
    bottom: 24,
    width,
    height: 24,
    toJSON: () => ({}),
  });
}

function firePointerMove(el: HTMLElement, clientX: number, pointerType: string) {
  // jsdom lacks native PointerEvent, so MouseEvent preserves clientX while allowing pointerType.
  const event = new MouseEvent('pointermove', { bubbles: true, clientX });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(el, event);
}

describe('RecordingPlayback waveform seeking', () => {
  const sampleTake = {
    url: 'blob:mock-take',
    durationSec: 10,
  };

  it('disables the seek slider when no take exists', () => {
    render(<RecordingPlayback take={null} />);

    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });
    expect(slider).toHaveAttribute('aria-disabled', 'true');
    expect(slider).toHaveAttribute('tabindex', '-1');
  });

  it('seeks audio currentTime and updates UI when clicking the waveform', () => {
    render(<RecordingPlayback take={sampleTake} />);

    const audio = screen.getByLabelText('Recording playback') as HTMLAudioElement;
    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });
    mockRect(slider, 100, 200);

    fireEvent.click(slider, { clientX: 200 }); // 50% of 10s = 5s

    expect(audio.currentTime).toBeCloseTo(5, 2);
    expect(slider).toHaveAttribute('aria-valuenow', '5');
    expect(screen.getByText('0:05 / 0:10')).toBeInTheDocument();
  });

  it('clamps seek clicks outside the waveform bounds', () => {
    render(<RecordingPlayback take={sampleTake} />);

    const audio = screen.getByLabelText('Recording playback') as HTMLAudioElement;
    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });
    mockRect(slider, 100, 200);

    fireEvent.click(slider, { clientX: 400 });
    expect(audio.currentTime).toBe(10);
    expect(screen.getByText('0:10 / 0:10')).toBeInTheDocument();

    fireEvent.click(slider, { clientX: 20 });
    expect(audio.currentTime).toBe(0);
    expect(screen.getByText('0:00 / 0:10')).toBeInTheDocument();
  });

  it('highlights bars before the pointer on hover and clears on pointer leave', () => {
    const { container } = render(<RecordingPlayback take={sampleTake} />);

    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });
    mockRect(slider, 0, 240);

    // Hover at 50% (12 of 24 bars)
    firePointerMove(slider, 120, 'mouse');
    const hoverLayers = container.querySelectorAll('[data-wave-layer="hover"]');
    expect(hoverLayers).toHaveLength(12);
    expect(container.querySelectorAll('[data-wave-layer="dim-played"]')).toHaveLength(0);

    fireEvent.pointerLeave(slider);
    expect(container.querySelectorAll('[data-wave-layer="hover"]')).toHaveLength(0);
  });

  it('dims played bars after the pointer when hovering behind current progress', () => {
    const { container } = render(<RecordingPlayback take={sampleTake} />);

    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });
    mockRect(slider, 0, 240);

    // Seek to 75% (18 of 24 bars played)
    fireEvent.click(slider, { clientX: 180 });

    // Hover behind at 25% (6 of 24 bars)
    firePointerMove(slider, 60, 'mouse');
    expect(container.querySelectorAll('[data-wave-layer="hover"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-wave-layer="dim-played"]')).toHaveLength(18);

    const playedBars = Array.from(
      container.querySelectorAll<HTMLElement>('[data-wave-layer="played"]'),
    );
    expect(playedBars.filter((el) => el.style.width === '100%')).toHaveLength(6);
    expect(playedBars.filter((el) => el.style.width === '0%')).toHaveLength(18);

    fireEvent.pointerLeave(slider);
    expect(container.querySelectorAll('[data-wave-layer="dim-played"]')).toHaveLength(0);
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('[data-wave-layer="played"]')).filter(
        (el) => el.style.width === '100%',
      ),
    ).toHaveLength(18);
  });

  it('does not apply a sticky hover highlight for touch pointers', () => {
    const { container } = render(<RecordingPlayback take={sampleTake} />);

    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });
    mockRect(slider, 0, 240);

    firePointerMove(slider, 120, 'touch');
    expect(container.querySelectorAll('[data-wave-layer="hover"]')).toHaveLength(0);
  });

  it('supports keyboard seeking with Arrow keys, Home, and End', () => {
    render(<RecordingPlayback take={sampleTake} />);

    const audio = screen.getByLabelText('Recording playback') as HTMLAudioElement;
    const slider = screen.getByRole('slider', { name: 'Seek recording playback' });

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(audio.currentTime).toBe(1);

    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });
    expect(audio.currentTime).toBe(6);

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(audio.currentTime).toBe(5);

    fireEvent.keyDown(slider, { key: 'End' });
    expect(audio.currentTime).toBe(10);

    fireEvent.keyDown(slider, { key: 'Home' });
    expect(audio.currentTime).toBe(0);
  });
});
