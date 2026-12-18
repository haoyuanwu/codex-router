import { computed, ref, unref, onMounted, onUnmounted } from 'vue';

// Only store presentation preferences. Safe in storage-restricted browser windows.
export function useStoredFlag(key, fallback = false) {
  const read = value => value === '1' ? true : value === '0' ? false : null;
  const saved = ref(null);
  try { saved.value = read(localStorage.getItem(key)); } catch { /* local state only */ }
  const sync = event => {
    if (event.key === key || event.key === null) saved.value = read(event.newValue);
  };
  onMounted(() => window.addEventListener('storage', sync));
  onUnmounted(() => window.removeEventListener('storage', sync));
  return computed({
    get: () => saved.value ?? !!unref(fallback),
    set: value => {
      saved.value = !!value;
      try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* local state only */ }
    },
  });
}
