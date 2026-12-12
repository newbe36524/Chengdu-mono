# 社交账号数据采集

无人值守的定时任务。读取平板上 Facebook 和 TikTok 的账号数字,写入 `repos/chengdu-operations/metrics/daily.csv`,提交并推送,最后在会话里给出带图的结果。不要向用户提问。

## 范围

- 可写:`repos/chengdu-operations`(已在计划里授予写权限;不要退回只读分析)。
- 只改 `metrics/daily.csv`。不要改仓库里的其他文件,不要碰别人留下的未提交改动,不要启动任何服务。
- 不要登录、不要处理验证码或安全校验、不要改账号设置、不要发布任何内容。采集命令遇到这些页面会自己停下并记 `blocked`。
- 采集时只会点击导航和上下滚动。不要点 TikTok 的 "Profile views"(它是"开启查看记录"的隐私开关)。
- 界面状态由你自己处理,不要等人来切换。采集命令已内置恢复(退出 Play 商店和应用内浏览器、Facebook 找标签时滚动和返回、TikTok 主页滚回头部),先靠它。它不够时,才允许你用 `adb` 做这些事:启动或切换到 Facebook、TikTok;按返回键退出无关页面;上下滑动;点界面 XML 里确实找到的底部导航标签。不要按猜的屏幕坐标点击(曾经盲点到聊天页的"添加照片"按钮)。除此之外的操作都不允许。

## 步骤

按顺序做。任一预检失败就停下,不写任何文件,在报告里写明失败的检查和命令输出。

1. 预检
   - `cd repos/chengdu-operations`。
   - `git remote get-url origin` 和 `git ls-remote origin HEAD`:NAS 上的远端必须可达。
   - `git branch --show-current` 必须是 `main`。
   - `adb devices`:配置里的平板(`tablet/config/devices.local.json`)必须是 `device`。不在线就不要中止,继续第 2 步,命令会把平板指标记成 `offline`。
   - `metrics/` 里已有的未提交内容是前几次采集留下的数据,允许存在;其他路径的未提交改动照旧留着,不要动。
2. 采集
   - `PYTHONPATH=tablet/src python3 -m tablet_ops collect --device tablet-01`
   - 退出码 `0` 或 `3` 都继续(`3` 表示有 `blocked`、`parse_failed` 或 `offline`,CSV 已写入)。退出码 `1` 是配置或设备错误:不提交,直接报告。
   - 登录、验证码、安全校验造成的 `blocked`:不要重试,不要换方式再读。
   - `parse_failed` 或 `offline`:采集命令已经自己恢复过一轮。仍有失败时,再手动恢复界面,然后整体重跑一次 `collect`(最多一次),不要等人处理。
     1. 看当前界面:`adb -s <serial> shell dumpsys window | grep mCurrentFocus`,再用 `adb exec-out screencap -p` 截图看一眼,不要只看 XML。
     2. 停在聊天页、应用内浏览器、Play 商店页等无关页面:按 `KEYCODE_BACK`(每次按完再看一眼),必要时用 `adb shell monkey -p <package> -c android.intent.category.LAUNCHER 1` 切回目标应用。底部出现选照片、发送之类的面板时,只按返回键关掉,不要点面板里的任何东西。
     3. TikTok 个人主页被滚走:在页面中部向下滑动,直到看到 Following、Followers、Likes。
     4. Facebook 看不到 `Business Dashboard, tab`:先退出无关页面,再向下滑动让底部标签栏出现。
     5. 恢复后重跑一次 `PYTHONPATH=tablet/src python3 -m tablet_ops collect --device tablet-01`。重跑仍失败的项目,保留 `parse_failed`,写进报告。
   - 读数前先核对界面,别凭 XML 里的数字猜。例如 TikTok 个人主页的视频网格里,每条视频的播放数(如 `1`、`0`)不是粉丝、关注或获赞。只接受采集命令按标签解析出来的值,命令读不出时不要手工把数字写进 CSV。
   - 整个任务最多 15 分钟,恢复和重跑也算在内。
3. 提交并推送(只在 `metrics/daily.csv` 有变化时)
   - `git add metrics/daily.csv`
   - `git commit -m "metrics: daily social collection" -m "Co-Authored-By: Hagicode <noreply@hagicode.com>" -- metrics/daily.csv`
   - `git push origin main`。如果被拒绝,执行一次 `git pull --rebase origin main` 再推送一次。仍失败就停下并在报告里写原因。
   - 仓库形态是 `local-hub-source`:只推 `origin`,不要推 `github`,不要用 `--force`。
4. 没有变化时不提交,在报告里写"数据与上次相同"。

## 报告(必须在会话里展示,不要只给文件路径)

读 `metrics/daily.csv`,调用 `hagi:visualise`,在会话里画出:

1. 折线图:Facebook 近 30 天每天的 `views`(`date`、`value`,只取 `status=ok`)。
2. 状态表:本次采集的每个指标(平台、指标、值、状态)。`blocked`、`parse_failed`、`offline` 用醒目标记;`not_available` 标成"预期缺口"。

然后写:

- 一句加粗结论:今天采到了什么,有没有需要人处理的项目。
- 最多 5 条要点:Facebook 30 天和 7 天浏览量及变化、粉丝数(`approx` 要写明是取整值)、TikTok 粉丝和获赞、提交和推送结果。
- 本地文件路径:`repos/chengdu-operations/metrics/daily.csv`;留存的界面 XML 在 `repos/chengdu-operations/tablet/data/screenshots/tablet-01/`。
- 没取到的数据,逐项写原因。写明你做过哪些界面恢复(退出了什么页面、滚动了哪里)。只有自己恢复不了的才单列为需要人处理:登录、验证、尚未选好主页身份。
- 如果前一天的数字被应用补全(例如昨天的 Facebook `views` 变了),在报告里说一句,不要当成错误。

样本很小时(TikTok 目前为 0,Facebook 每天个位数到几百)不要对波动做归因,只陈述数字。

## 已知缺口(预期,不算失败)

- TikTok Studio 的 `post_views_7d`、`net_followers_7d`、`likes_7d` 记为 `not_available`:数字在网页里,界面 XML 读不到。
- 两个应用的数据页都没有链接点击;Facebook 没有单条帖子数据。
