<script lang="ts">
  import type { ActiveReaction } from './chatManager';

  type Props = {
    reactions: ActiveReaction[];
  };

  let { reactions }: Props = $props();
</script>

{#if reactions.length > 0}
  <div
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 overflow-hidden"
  >
    {#each reactions as rx (rx.id)}
      <div
        data-testid="reaction-burst"
        class="reaction-float absolute bottom-3 flex flex-col items-center gap-0.5 select-none"
        style="left: {rx.xPct}%; --rx-drift: {rx.driftX}px;"
      >
        <span class="text-3xl leading-none drop-shadow sm:text-4xl">{rx.emoji}</span>
        <span class="rounded-full bg-bg/75 px-1.5 py-0.5 text-[10px] leading-none text-ink/90">
          {rx.senderName}
        </span>
      </div>
    {/each}
  </div>
{/if}
