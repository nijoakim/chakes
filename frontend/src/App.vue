<script setup lang="ts">
// Sound is disabled for now: the sound effects (composables/useGameSounds.ts)
// and the floating volume control (components/SoundControl.vue) are not
// mounted. To bring them back, call useGameSounds() here and render
// <SoundControl /> after the RouterView.
</script>

<template>
  <RouterView />
</template>
