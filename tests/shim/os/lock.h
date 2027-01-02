// Just enough of Apple's lock to try plugin/Kernel.hpp on any computer, on one thread.
#pragma once
typedef int os_unfair_lock;
#define OS_UNFAIR_LOCK_INIT 0
inline bool os_unfair_lock_trylock(os_unfair_lock*) { return true; }
inline void os_unfair_lock_lock(os_unfair_lock*) {}
inline void os_unfair_lock_unlock(os_unfair_lock*) {}
