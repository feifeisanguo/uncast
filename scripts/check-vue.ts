// vue-tsc transforms the JS compiler, which is no longer shipped by native tsc 7.
// Pass its supported compiler explicitly; never replace the project's root tsc.
import { run } from 'vue-tsc';

run(import.meta.resolveSync('typescript-vue/lib/tsc'));
