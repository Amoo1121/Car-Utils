import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

// The Linux/Docker build does not include Apple's frameworks.
if (process.platform === "darwin") {
  const target = "dist/fuel-ocr";
  rmSync(target, { force: true });
  if (spawnSync("/usr/bin/xcrun", ["--find", "swiftc"]).status !== 0) {
    console.warn("未找到 Swift 编译器，截图识别不可用。安装 Xcode 命令行工具后请重新构建。");
  } else {
    const result = spawnSync("/usr/bin/xcrun", ["swiftc", "-O", "src/fuelOCR.swift", "-o", target], { stdio: "inherit" });
    if (result.status !== 0) process.exit(1);
  }
}
