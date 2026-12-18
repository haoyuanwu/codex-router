import { ref, computed } from 'vue';

// Persist only opaque node references or existing local group names, never an address or key.
export function useDisclosure(storageKey, keys, openInitially = false) {
  const choices = ref(new Map());
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (Array.isArray(saved)) choices.value = new Map(saved.filter(x=> Array.isArray(x) && typeof x[0]==='string' && typeof x[1]==='boolean'));
  } catch { /* private storage */ }
  const expanded = key => choices.value.get(key) ?? openInitially;
  const allOpen = computed(()=>keys.value.length>0 && keys.value.every(expanded));
  function store() {
    if (!keys.value.length) return;
    const entries = keys.value.map(key=>[key,expanded(key)]);
    try { localStorage.setItem(storageKey,JSON.stringify(entries)); } catch { /* memory only */ }
  }
  function toggle(key){
    choices.value.set(key,!expanded(key));
    store();
  }
  function toggleAll(){
    const next=!allOpen.value;
    for(const key of keys.value) choices.value.set(key,next);
    store();
  }
  return { expanded, toggle, toggleAll, allOpen };
}
