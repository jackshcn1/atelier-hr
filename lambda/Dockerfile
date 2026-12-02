# The nightly pull, in a container.
#
# ## Why a container and not a zip
#
# The pull needs a real browser — Petpooja answers with a page, not with a
# file. A Lambda function uploaded as a zip can carry a **layer** of 50MB, and
# Chromium on its own is about 67MB compressed, so it will not fit. A
# container image has no such limit, so the browser travels with the code.
#
# The base image is Amazon Linux 2023, which is what the browser package
# expects and the only version of it that Lambda supports with a container.

FROM public.ecr.aws/lambda/nodejs:22

# The project's own dependencies.
#
# `--ignore-scripts` is safe here: not one of the production dependencies
# has an install script, and running them would only risk something
# downloading a browser that is already in the image.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

# The Parameter Store client, which the job uses to read the four secrets and
# to record what it has pulled.
#
# It is installed **here** rather than added to the project's own
# dependencies, so the website does not carry a library it has no use for.
RUN npm install --omit=dev --ignore-scripts @aws-sdk/client-ssm

# The code the pull needs: the library and the sync engine. The website's own
# pages are not in the image — the pull never looks at them.
COPY lib ./lib
COPY scripts ./scripts

# The browser package unpacks the libraries Chromium cannot start without
# **only** when it decides it is running on Amazon Linux 2023, and it decides
# that by looking at these two names. It is that image, so they are named
# here: the check is then certain rather than likely.
#
# Lambda sets these itself for a container image, and to the same values, so
# this is belt and braces rather than a replacement.
ENV AWS_EXECUTION_ENV=AWS_Lambda_nodejs22.x \
    AWS_LAMBDA_JS_RUNTIME=nodejs22.x \
    NODE_ENV=production \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PETPOOJA_HEADLESS=true \
    PETPOOJA_DOWNLOAD_TIMEOUT=180000

# The handler.
CMD ["lambda/nightly-sync.handler"]
