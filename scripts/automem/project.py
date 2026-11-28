"""The project a hook or command runs for: the folder Claude Code keys auto memory on, whether it's a git
repo, its memory folder, this checkout's branch and its handoff note, and whether auto memory is on.

Every hook and command asks these the same way through here. What isn't needed isn't asked: the branch,
the folder and the memory switch are looked up the first time they're read.
"""

from functools import cached_property

from automem import claudecode, gitrepo, handoff, session


class Project:
    def __init__(self, cwd):
        self.cwd = cwd
        self.root, self.is_git = gitrepo.project_root(cwd) if cwd else (None, False)

    @classmethod
    def of_hook(cls, data):
        """The project the session started in (Claude Code keeps its memory there whatever cd ran)."""
        return cls(session.start_dir(data))

    @cached_property
    def folder(self):
        """This project's auto-memory folder, or None outside a project."""
        return claudecode.memory_dir(self.root) if self.root else None

    @cached_property
    def branch(self):
        """The branch checked out where the session works, or None (no repo, detached HEAD)."""
        return gitrepo.branch(self.cwd) if self.is_git else None

    @cached_property
    def handoff(self):
        """This branch's handoff note: handoff-<branch>.md, or handoff.md outside a branch."""
        return handoff.handoff_name(self.branch)

    @cached_property
    def memory_on(self):
        """In a project, with built-in auto memory on: the plugin stays out of the way elsewhere."""
        return bool(self.root) and claudecode.auto_memory_on(self.root)
