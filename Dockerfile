# syntax=docker/dockerfile:1
# Multi-stage production build: React/Vite UI -> Spring Boot (Java 21 + Maven) -> minimal JRE image.
# Render builds this image remotely; no local Docker installation is required.

# 1. Build the React + TypeScript production bundle
FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 2. Build the Spring Boot executable jar with Java 21, embedding the freshly built UI
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml ./
COPY src ./src
# Replace the checked-in prebuilt UI with the bundle built in stage 1.
RUN rm -rf src/main/resources/static
COPY --from=ui /ui/dist/ ./src/main/resources/static/
RUN mvn -B -DskipTests package

# 3. Runtime image: Java 21 JRE only, no source, no .env, no credentials
FROM eclipse-temurin:21-jre
WORKDIR /app
ENV PORT=8080
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75.0"
COPY --from=build /app/target/tomato-live-0.1.0.jar /app/tomato-live.jar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/tomato-live.jar"]
