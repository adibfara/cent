import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  UnifiedClipPlayer,
  type UnifiedClipPlayerHandle,
} from '../shared/media/UnifiedClipPlayer';

interface CreatedPlayer {
  opts: {
    playerVars: Record<string, number | string>;
    events: {
      onReady: (ev: { target: FakeYTPlayer }) => void;
      onStateChange: (ev: { data: number }) => void;
      onError: () => void;
    };
  };
  player: FakeYTPlayer;
}

class FakeYTPlayer {
  playVideo = vi.fn();
  pauseVideo = vi.fn();
  seekTo = vi.fn();
  setPlaybackRate = vi.fn();
  getCurrentTime = vi.fn(() => 9);
  getDuration = vi.fn(() => 120);
  destroy = vi.fn();

  constructor(_el: HTMLElement, opts: CreatedPlayer['opts']) {
    created = { opts, player: this };
  }
}

let created: CreatedPlayer | null = null;

function PlayerHarness() {
  const ref = useRef<UnifiedClipPlayerHandle | null>(null);
  return (
    <>
      <UnifiedClipPlayer
        ref={ref}
        videoUrl="https://www.youtube.com/watch?v=abc123"
        startSec={10}
        endSec={20}
        paddingSec={0.2}
      />
      <button type="button" onClick={() => ref.current?.playRange()}>
        Play clip
      </button>
    </>
  );
}

describe('UnifiedClipPlayer YouTube first play', () => {
  beforeEach(() => {
    created = null;
    window.YT = { Player: FakeYTPlayer as never };
  });

  afterEach(() => {
    cleanup();
    delete window.YT;
  });

  it('queues play until ready and does not seek before playback starts', async () => {
    const user = userEvent.setup();
    render(<PlayerHarness />);

    await waitFor(() => expect(created).not.toBeNull());
    expect(created!.opts.playerVars.start).toBe(9);

    // Clicking play before the embed is ready must not be lost.
    await user.click(screen.getByRole('button', { name: /Play clip/i }));
    expect(created!.player.playVideo).not.toHaveBeenCalled();

    act(() => {
      created!.opts.events.onReady({ target: created!.player });
    });
    expect(created!.player.playVideo).toHaveBeenCalledTimes(1);
    expect(created!.player.seekTo).not.toHaveBeenCalled();

    // Once PLAYING fires, refine the coarse start offset to the exact one.
    act(() => {
      created!.opts.events.onStateChange({ data: 1 });
    });
    expect(created!.player.seekTo).toHaveBeenCalledWith(9.8, true);

    // Replays after the stream has started can seek immediately.
    await user.click(screen.getByRole('button', { name: /Play clip/i }));
    expect(created!.player.seekTo).toHaveBeenLastCalledWith(9.8, true);
    expect(created!.player.playVideo).toHaveBeenCalledTimes(2);
  });
});
