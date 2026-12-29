<script lang="ts">
  type Props = {
    size?: number;
    class?: string;
  };

  let { size = 28, class: className = '' }: Props = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 64 64"
  width={size}
  height={size}
  aria-hidden="true"
  class={className}
>
  <rect width="64" height="64" rx="16" fill="#171513" />
  <rect
    x="11"
    y="16"
    width="32"
    height="24"
    rx="6"
    fill="none"
    stroke="#e59a4a"
    stroke-opacity="0.45"
    stroke-width="3.2"
  />
  <rect
    x="21"
    y="24"
    width="32"
    height="24"
    rx="6"
    fill="#171513"
    stroke="#e59a4a"
    stroke-width="3.2"
  />
  <path
    d="M33.5 31.2c0-.8.9-1.3 1.6-.9l7.6 4.8c.7.4.7 1.4 0 1.8l-7.6 4.8c-.7.4-1.6-.1-1.6-.9v-9.6Z"
    fill="#e59a4a"
  />
</svg>
