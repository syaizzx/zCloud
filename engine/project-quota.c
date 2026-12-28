/* Query the bind-mounted XFS filesystem without opening a host block device. */
#include <err.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/dqblk_xfs.h>
#include <linux/quota.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

static unsigned long number(const char *text, unsigned long maximum)
{
    char *end;
    errno = 0;
    unsigned long value = strtoul(text, &end, 10);
    if (errno || end == text || *end || value > maximum)
        errx(1, "Invalid quota argument");
    return value;
}

static void quota(int fd, unsigned command, unsigned id, void *result)
{
    if (syscall(SYS_quotactl_fd, fd, QCMD(command, PRJQUOTA), id, result) < 0)
        err(1, "Project quota");
}

int main(int argc, char **argv)
{
    int fd = open("/storage", O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    if (fd < 0) err(1, "Open storage");
    if (argc == 2 && strcmp(argv[1], "check") == 0) {
        struct fs_quota_statv state = { .qs_version = FS_QSTATV_VERSION1 };
        quota(fd, Q_XGETQSTATV, 0, &state);
        return !(state.qs_flags & FS_QUOTA_PDQ_ENFD);
    }
    if (argc != 4) errx(1, "Expected check, set or verify");
    unsigned id = number(argv[2], 999999999);
    if (!id) errx(1, "Expected a nonzero project ID");
    uint64_t blocks = (uint64_t)number(argv[3], 99999999) * 2048;
    fs_disk_quota_t limits = {
        .d_version = FS_DQUOT_VERSION, .d_flags = FS_PROJ_QUOTA, .d_id = id,
        .d_fieldmask = FS_DQ_BSOFT | FS_DQ_BHARD, .d_blk_hardlimit = blocks
    };
    if (strcmp(argv[1], "set") == 0) {
        quota(fd, Q_XSETQLIM, id, &limits);
        return 0;
    }
    if (strcmp(argv[1], "verify") != 0) errx(1, "Unknown quota action");
    memset(&limits, 0, sizeof(limits));
    quota(fd, Q_XGETQUOTA, id, &limits);
    return limits.d_blk_hardlimit != blocks;
}
