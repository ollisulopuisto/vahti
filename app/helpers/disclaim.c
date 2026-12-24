// disclaim COMMAND [ARGS...]: becomes COMMAND, answerable for itself to macOS.
//
// macOS lets a program use the privacy permissions of the app that started it, Full Disk Access included. Vahti also
// starts programs any other program of the user's could replace: the model's Python, claude, codex, gh. Those run
// through this, with what they were granted themselves and none of Vahti's (daemon/lib/child-process.mjs).
//
// The process ID, environment, open files and session stay the same. When macOS can't do it, COMMAND does not run.
#include <dlfcn.h>
#include <errno.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>

extern char **environ;

static int refuse(const char *why) {
  fprintf(stderr, "disclaim: %s\n", why);
  return 126;
}

int main(int argc, char **argv) {
  if (argc < 2 || argv[1][0] != '/') return refuse("needs an absolute path");
  int (*disclaim)(posix_spawnattr_t *, int) = (int (*)(posix_spawnattr_t *, int))dlsym(RTLD_DEFAULT, "responsibility_spawnattrs_setdisclaim");
  if (!disclaim) return refuse("not available on this macOS");
  posix_spawnattr_t how;
  int failed = posix_spawnattr_init(&how);
  if (!failed) failed = posix_spawnattr_setflags(&how, POSIX_SPAWN_SETEXEC);
  if (!failed) failed = disclaim(&how, 1);
  if (!failed) failed = posix_spawn(NULL, argv[1], NULL, &how, argv + 1, environ);
  return refuse(strerror(failed));
}
